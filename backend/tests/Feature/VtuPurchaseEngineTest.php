<?php

namespace Tests\Feature;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\VtuProviderException;
use App\Exceptions\WalletSettlementException;
use App\Models\IdempotencyKey;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\Vtu\MockVtuProvider;
use App\Services\Vtu\NullVtuProvider;
use App\Services\Vtu\VtuPurchaseService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use LogicException;
use Tests\TestCase;

class VtuPurchaseEngineTest extends TestCase
{
    use RefreshDatabase;

    private MockVtuProvider $mockProvider;

    protected function setUp(): void
    {
        parent::setUp();

        // Hard safety guard: never touch live danmusa_data_sub.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.vtu', [
            'driver' => 'mock',
            'base_url' => null,
            'api_key' => null,
            'secret_key' => null,
            'public_key' => null,
            'webhook_secret' => null,
            'timeout' => 20,
            'min_airtime_ngn' => 50,
            'max_airtime_ngn' => 50000,
            'purchase_rate_limit_per_minute' => 15,
            'read_rate_limit_per_minute' => 60,
        ]);

        $this->mockProvider = new MockVtuProvider();
        $this->app->instance(VtuProviderInterface::class, $this->mockProvider);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(array $overrides = []): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => $overrides['full_name'] ?? 'VTU Test User',
            'email' => $overrides['email'] ?? "vtu-{$suffix}@danmusa.test",
            'phone' => $overrides['phone'] ?? ('080' . random_int(10000000, 99999999)),
            'password' => 'TestPass123!',
            'transaction_pin_hash' => bcrypt('1234'),
            'role' => $overrides['role'] ?? 'customer',
            'status' => $overrides['user_status'] ?? 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $available = $overrides['available_balance_kobo'] ?? 100000;
        $locked = $overrides['locked_balance_kobo'] ?? 0;

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => $available,
            'ledger_balance_kobo' => $overrides['ledger_balance_kobo'] ?? ($available + $locked),
            'locked_balance_kobo' => $locked,
            'status' => $overrides['wallet_status'] ?? 'active',
        ]);

        return compact('user', 'wallet');
    }

    /**
     * @return array{airtime_mtn: VtuProduct, airtime_airtel: VtuProduct, data_mtn_1gb: VtuProduct, data_inactive: VtuProduct}
     */
    private function seedCatalog(): array
    {
        $airtimeMtn = VtuProduct::create([
            'code' => 'AIRTIME-MTN',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'MTN',
            'provider_code' => 'PRV-SECRET-MTN-AIR',
            'name' => 'MTN Airtime VTU',
            'category' => 'VTU',
            'customer_price_kobo' => 0,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        $airtimeAirtel = VtuProduct::create([
            'code' => 'AIRTIME-AIRTEL',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'Airtel',
            'provider_code' => 'PRV-SECRET-AIRTEL-AIR',
            'name' => 'Airtel Airtime VTU',
            'category' => 'VTU',
            'customer_price_kobo' => 0,
            'fee_kobo' => 1000,
            'active' => true,
        ]);

        $dataMtn1gb = VtuProduct::create([
            'code' => 'MTN-SME-1GB',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider_code' => 'PRV-SECRET-MTN-1GB',
            'name' => 'MTN 1GB SME Data',
            'category' => 'SME',
            'allowance_label' => '1GB',
            'validity_days' => 30,
            'customer_price_kobo' => 35000,
            'reseller_price_kobo' => 31000,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        $dataInactive = VtuProduct::create([
            'code' => 'GLO-INACTIVE-5GB',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'Glo',
            'provider_code' => 'PRV-SECRET-GLO-5GB',
            'name' => 'Glo 5GB Discontinued',
            'category' => 'Monthly',
            'allowance_label' => '5GB',
            'validity_days' => 30,
            'customer_price_kobo' => 120000,
            'fee_kobo' => 0,
            'active' => false,
        ]);

        return [
            'airtime_mtn' => $airtimeMtn,
            'airtime_airtel' => $airtimeAirtel,
            'data_mtn_1gb' => $dataMtn1gb,
            'data_inactive' => $dataInactive,
        ];
    }

    public function test_provider_binding_defaults_to_null_provider_and_mock_supports_balance(): void
    {
        config()->set('services.vtu.driver', 'null');
        $freshNull = new NullVtuProvider();
        $this->assertSame('null', $freshNull->providerName());
        $this->assertFalse($freshNull->supportsBalanceEnquiry());
        $this->assertNull($freshNull->getBalance());

        $this->assertTrue($this->mockProvider->supportsBalanceEnquiry());
        $this->assertSame(['balance_kobo' => 10000000, 'currency' => 'NGN'], $this->mockProvider->getBalance());
    }

    public function test_product_listing_requires_auth_and_returns_only_active_sanitized_products(): void
    {
        $this->seedCatalog();

        // Unauthenticated blocked
        $this->getJson('/api/v1/vtu/products')->assertStatus(401);
        $this->getJson('/api/v1/vtu/airtime/networks')->assertStatus(401);
        $this->getJson('/api/v1/vtu/data/plans')->assertStatus(401);

        $fixtures = $this->createUserWithWallet();
        Sanctum::actingAs($fixtures['user']);

        // Combined listing hides inactive products and internal provider_code
        $all = $this->getJson('/api/v1/vtu/products');
        $all->assertStatus(200)->assertJson(['success' => true]);
        $this->assertCount(2, $all->json('data.airtime_networks'));
        $this->assertCount(1, $all->json('data.data_plans'));
        $this->assertStringNotContainsString('PRV-SECRET', (string) $all->getContent());

        // Airtime networks listing
        $networks = $this->getJson('/api/v1/vtu/airtime/networks');
        $networks->assertStatus(200)->assertJsonCount(2, 'data');

        // Data plans listing + network filter
        $plans = $this->getJson('/api/v1/vtu/data/plans?network=MTN');
        $plans->assertStatus(200)
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.code', 'MTN-SME-1GB')
            ->assertJsonPath('data.0.price_kobo', 35000)
            ->assertJsonPath('data.0.total_price_kobo', 35000);

        // Invalid network filter rejected
        $this->getJson('/api/v1/vtu/data/plans?network=UnknownNet')->assertStatus(422);
    }

    public function test_successful_airtime_purchase_debits_atomically_and_sanitizes_provider_metadata(): void
    {
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet([
            'available_balance_kobo' => 100000,
            'locked_balance_kobo' => 25000,
        ]);

        // Provider returns a response containing sensitive keys that must never leak.
        $this->mockProvider->usingPurchaseHandler(function (array $req): array {
            return [
                'status' => 'delivered',
                'provider_reference' => 'PRV-AIR-9001',
                'message' => 'Airtime delivered',
                'api_key' => 'vtu_secret_must_be_stripped',
                'authorization_token' => 'bearer_must_be_stripped',
            ];
        });

        Sanctum::actingAs($fixtures['user']);

        // Client attempts to supply tampered fee/price; server must ignore and compute authoritatively.
        $response = $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'Airtel',
            'phone' => '+234 802 123 4567',
            'amount' => 500,
            'fee_kobo' => 0,
            'total_charged_kobo' => 1,
        ], [
            'Idempotency-Key' => 'idem-air-success-1',
        ]);

        $response->assertStatus(201)
            ->assertJson([
                'success' => true,
                'data' => [
                    'refunded' => false,
                    'reversal_reference' => null,
                    'order' => [
                        'service' => 'airtime',
                        'network' => 'Airtel',
                        'recipient' => '08021234567',
                        'amount_kobo' => 50000,
                        'fee_kobo' => 1000,
                        'total_charged_kobo' => 51000,
                        'status' => VtuOrder::STATUS_SUCCESSFUL,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 49000,
                        'ledger_balance_kobo' => 74000,
                        'locked_balance_kobo' => 25000,
                    ],
                ],
            ]);

        $rawBody = (string) $response->getContent();
        $this->assertStringNotContainsString('vtu_secret_must_be_stripped', $rawBody);
        $this->assertStringNotContainsString('bearer_must_be_stripped', $rawBody);

        $order = VtuOrder::firstOrFail();
        $this->assertStringStartsWith('DMS-AIR-', $order->reference);
        $this->assertSame('PRV-AIR-9001', $order->provider_reference);
        $this->assertNotNull($order->completed_at);

        // Verify immutable debit ledger entry linked to order.
        $this->assertSame(1, WalletTransaction::count());
        $tx = WalletTransaction::firstOrFail();
        $this->assertSame($order->reference, $tx->reference);
        $this->assertSame($order->id, $tx->related_order_id);
        $this->assertSame(WalletTransaction::DIRECTION_DEBIT, $tx->direction);
        $this->assertSame(WalletTransaction::SOURCE_VTU_AIRTIME, $tx->source);
        $this->assertSame(51000, $tx->amount_kobo);
        $this->assertSame(100000, $tx->balance_before_kobo);
        $this->assertSame(49000, $tx->balance_after_kobo);
    }

    public function test_successful_data_purchase_uses_server_side_pricing_and_ignores_client_price(): void
    {
        $catalog = $this->seedCatalog();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 100000]);
        Sanctum::actingAs($fixtures['user']);

        // Client attempts to inject amount=1; server strictly charges vtu_products.customer_price_kobo (35000).
        $response = $this->postJson('/api/v1/vtu/orders/data', [
            'transaction_pin' => '1234',
            'product_code' => 'MTN-SME-1GB',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 1,
            'price_kobo' => 1,
        ], [
            'Idempotency-Key' => 'idem-data-success-1',
        ]);

        $response->assertStatus(201)
            ->assertJson([
                'success' => true,
                'data' => [
                    'order' => [
                        'service' => 'data',
                        'network' => 'MTN',
                        'recipient' => '08031234567',
                        'product_code' => 'MTN-SME-1GB',
                        'amount_kobo' => 35000,
                        'fee_kobo' => 0,
                        'total_charged_kobo' => 35000,
                        'status' => VtuOrder::STATUS_SUCCESSFUL,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 65000,
                        'ledger_balance_kobo' => 65000,
                    ],
                ],
            ]);

        // Inactive plan and network mismatch rejected without debit or provider call.
        $this->postJson('/api/v1/vtu/orders/data', [
            'transaction_pin' => '1234',
            'product_code' => $catalog['data_inactive']->code,
            'phone' => '08051234567',
        ], ['Idempotency-Key' => 'idem-data-inactive'])->assertStatus(422)->assertJson(['reason' => 'product_unavailable']);

        $this->postJson('/api/v1/vtu/orders/data', [
            'transaction_pin' => '1234',
            'product_code' => 'MTN-SME-1GB',
            'network' => 'Glo',
            'phone' => '08051234567',
        ], ['Idempotency-Key' => 'idem-data-mismatch'])->assertStatus(422)->assertJson(['reason' => 'network_mismatch']);

        $this->assertCount(1, $this->mockProvider->recordedRequests);
        $this->assertSame(1, VtuOrder::count());
        $this->assertSame(65000, $fixtures['wallet']->fresh()->available_balance_kobo);
    }

    public function test_insufficient_balance_and_ineligible_accounts_never_debit_or_go_negative(): void
    {
        $this->seedCatalog();

        // Low balance (₦200 = 20000 kobo) attempting ₦500 airtime and ₦350 data
        $lowBal = $this->createUserWithWallet(['available_balance_kobo' => 20000]);
        Sanctum::actingAs($lowBal['user']);

        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 500,
        ], ['Idempotency-Key' => 'idem-low-air'])
            ->assertStatus(422)
            ->assertJson(['success' => false, 'reason' => 'insufficient_balance']);

        $this->postJson('/api/v1/vtu/orders/data', [
            'transaction_pin' => '1234',
            'product_code' => 'MTN-SME-1GB',
            'phone' => '08031234567',
        ], ['Idempotency-Key' => 'idem-low-data'])
            ->assertStatus(422)
            ->assertJson(['success' => false, 'reason' => 'insufficient_balance']);

        $this->assertSame(20000, $lowBal['wallet']->fresh()->available_balance_kobo);

        // Suspended account and frozen wallet rejected with 403
        $suspended = $this->createUserWithWallet(['user_status' => 'Suspended', 'available_balance_kobo' => 100000]);
        Sanctum::actingAs($suspended['user']);
        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 500,
        ], ['Idempotency-Key' => 'idem-susp'])
            ->assertStatus(403)
            ->assertJson(['reason' => 'user_not_eligible']);

        $frozen = $this->createUserWithWallet(['wallet_status' => 'frozen', 'available_balance_kobo' => 100000]);
        Sanctum::actingAs($frozen['user']);
        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 500,
        ], ['Idempotency-Key' => 'idem-froz'])
            ->assertStatus(403)
            ->assertJson(['reason' => 'wallet_not_active']);

        $this->assertCount(0, $this->mockProvider->recordedRequests);
        $this->assertSame(0, VtuOrder::count());
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_invalid_recipient_phone_and_invalid_airtime_amounts_are_rejected(): void
    {
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 500000]);
        Sanctum::actingAs($fixtures['user']);

        config()->set('services.vtu.purchase_rate_limit_per_minute', 50);

        foreach (['12345', '05012345678', '0803123456', '080312345678', 'not-a-phone'] as $i => $badPhone) {
            $this->postJson('/api/v1/vtu/orders/airtime', [
                'transaction_pin' => '1234',
                'network' => 'MTN',
                'phone' => $badPhone,
                'amount' => 500,
            ], ['Idempotency-Key' => 'idem-bad-phone-' . $i])->assertStatus(422);
        }

        foreach ([0, -100, 49, 49.99, 50000.01, 50001, 100.123] as $i => $badAmt) {
            $this->postJson('/api/v1/vtu/orders/airtime', [
                'transaction_pin' => '1234',
                'network' => 'MTN',
                'phone' => '08031234567',
                'amount' => $badAmt,
            ], ['Idempotency-Key' => 'idem-bad-amt-' . $i])->assertStatus(422);
        }

        $this->assertCount(0, $this->mockProvider->recordedRequests);
        $this->assertSame(500000, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(0, VtuOrder::count());
        $this->assertSame(0, IdempotencyKey::count());
    }

    public function test_duplicate_idempotency_requests_replay_without_double_debit_and_conflicts_return_409(): void
    {
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 100000]);
        Sanctum::actingAs($fixtures['user']);

        // Missing Idempotency-Key rejected
        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 200,
        ])->assertStatus(400);

        // First request succeeds
        $first = $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 200,
        ], ['Idempotency-Key' => 'idem-vtu-replay-1']);
        $first->assertStatus(201);

        // Exact retry replays cached 201 without debiting again or calling provider again
        $second = $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 200,
        ], ['Idempotency-Key' => 'idem-vtu-replay-1']);
        $second->assertStatus(201)
            ->assertHeader('Idempotency-Replayed', 'true')
            ->assertExactJson($first->json());

        // Same key with different payload rejected with 409
        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 300,
        ], ['Idempotency-Key' => 'idem-vtu-replay-1'])->assertStatus(409);

        $this->assertCount(1, $this->mockProvider->recordedRequests);
        $this->assertSame(80000, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(1, VtuOrder::count());
        $this->assertSame(1, WalletTransaction::count());
    }

    public function test_confirmed_provider_failure_triggers_atomic_compensating_refund_and_replays_safely(): void
    {
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet([
            'available_balance_kobo' => 100000,
            'locked_balance_kobo' => 15000,
        ]);
        $this->mockProvider->setDefaultOutcome(VtuProviderInterface::OUTCOME_FAILED);

        Sanctum::actingAs($fixtures['user']);

        $first = $this->postJson('/api/v1/vtu/orders/data', [
            'transaction_pin' => '1234',
            'product_code' => 'MTN-SME-1GB',
            'phone' => '08031234567',
        ], ['Idempotency-Key' => 'idem-vtu-fail-1']);

        $first->assertStatus(502)
            ->assertJson([
                'success' => false,
                'data' => [
                    'refunded' => true,
                    'order' => [
                        'status' => VtuOrder::STATUS_REVERSED,
                        'refunded' => true,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 100000,
                        'ledger_balance_kobo' => 115000,
                        'locked_balance_kobo' => 15000,
                    ],
                ],
            ]);

        $orderRef = $first->json('data.order.reference');
        $reversalRef = $first->json('data.reversal_reference');
        $this->assertSame('REV-' . $orderRef, $reversalRef);

        // Two immutable ledger entries exist: original debit + compensating credit.
        $this->assertSame(2, WalletTransaction::count());
        $debit = WalletTransaction::where('reference', $orderRef)->firstOrFail();
        $credit = WalletTransaction::where('reference', $reversalRef)->firstOrFail();
        $this->assertSame(WalletTransaction::DIRECTION_DEBIT, $debit->direction);
        $this->assertSame(WalletTransaction::DIRECTION_CREDIT, $credit->direction);
        $this->assertSame(WalletTransaction::SOURCE_ORDER_REVERSAL, $credit->source);
        $this->assertSame(35000, $credit->amount_kobo);
        $this->assertSame(65000, $credit->balance_before_kobo);
        $this->assertSame(100000, $credit->balance_after_kobo);

        // Duplicate idempotency retry replays cached 502 without re-debiting or re-refunding.
        $retry = $this->postJson('/api/v1/vtu/orders/data', [
            'transaction_pin' => '1234',
            'product_code' => 'MTN-SME-1GB',
            'phone' => '08031234567',
        ], ['Idempotency-Key' => 'idem-vtu-fail-1']);
        $retry->assertStatus(502)
            ->assertHeader('Idempotency-Replayed', 'true')
            ->assertExactJson($first->json());

        $this->assertCount(1, $this->mockProvider->recordedRequests);
        $this->assertSame(2, WalletTransaction::count());
        $this->assertSame(100000, $fixtures['wallet']->fresh()->available_balance_kobo);
    }

    public function test_provider_timeout_and_uncertain_status_stay_pending_without_automatic_refund(): void
    {
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 100000]);
        $this->mockProvider->setDefaultOutcome('timeout');

        Sanctum::actingAs($fixtures['user']);

        $timeoutRes = $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 400,
        ], ['Idempotency-Key' => 'idem-timeout-1']);

        // 202 Accepted: debited and pending reconciliation; NO automatic refund!
        $timeoutRes->assertStatus(202)
            ->assertJson([
                'success' => true,
                'data' => [
                    'refunded' => false,
                    'reversal_reference' => null,
                    'order' => [
                        'status' => VtuOrder::STATUS_PENDING,
                        'reconciliation_required' => true,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 60000,
                    ],
                ],
            ]);

        $orderRef = $timeoutRes->json('data.order.reference');
        $this->assertSame(1, WalletTransaction::count());
        $this->assertSame(0, WalletTransaction::where('source', WalletTransaction::SOURCE_ORDER_REVERSAL)->count());

        // Retrying same Idempotency-Key replays 202 without double-debiting!
        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 400,
        ], ['Idempotency-Key' => 'idem-timeout-1'])
            ->assertStatus(202)
            ->assertHeader('Idempotency-Replayed', 'true');
        $this->assertSame(60000, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(1, VtuOrder::count());

        // Ambiguous unknown status also remains Pending without refund.
        $this->mockProvider->usingPurchaseHandler(fn () => ['status' => 'ambiguous_weird_state']);
        $uncertainRes = $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 100,
        ], ['Idempotency-Key' => 'idem-ambiguous-1']);
        $uncertainRes->assertStatus(202)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_PENDING)
            ->assertJsonPath('data.refunded', false);
        $this->assertSame(50000, $fixtures['wallet']->fresh()->available_balance_kobo);

        // Later reconciliation resolves the timed-out order cleanly when provider confirms success.
        $this->mockProvider->usingStatusHandler(fn () => ['status' => 'success', 'provider_reference' => 'PRV-RECON-1']);
        $reconciled = $this->app->make(VtuPurchaseService::class)->reconcileOrder($orderRef);
        $this->assertSame(VtuOrder::STATUS_SUCCESSFUL, $reconciled['order']->status);
        $this->assertSame(50000, $fixtures['wallet']->fresh()->available_balance_kobo);
    }

    public function test_duplicate_outcome_processing_never_double_refunds_or_corrupts_terminal_orders(): void
    {
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 100000]);
        $this->mockProvider->setDefaultOutcome(VtuProviderInterface::OUTCOME_PENDING);

        Sanctum::actingAs($fixtures['user']);

        $res = $this->postJson('/api/v1/vtu/orders/data', [
            'transaction_pin' => '1234',
            'product_code' => 'MTN-SME-1GB',
            'phone' => '08031234567',
        ], ['Idempotency-Key' => 'idem-dup-cb-1']);
        $res->assertStatus(202);
        $orderRef = $res->json('data.order.reference');

        $service = $this->app->make(VtuPurchaseService::class);

        // First confirmed failure callback refunds once.
        $r1 = $service->applyProviderOutcome($orderRef, ['status' => 'failed', 'message' => 'Rejected']);
        $this->assertTrue($r1['refunded']);
        $this->assertSame(100000, $fixtures['wallet']->fresh()->available_balance_kobo);

        // Duplicate failure callback is harmless and NEVER double-refunds.
        $r2 = $service->applyProviderOutcome($orderRef, ['status' => 'failed', 'message' => 'Rejected duplicate']);
        $this->assertSame(100000, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(1, WalletTransaction::where('source', WalletTransaction::SOURCE_ORDER_REVERSAL)->count());
        $this->assertSame(2, WalletTransaction::count());

        // Late success callback on already reversed order is safely rejected with 409.
        try {
            $service->applyProviderOutcome($orderRef, ['status' => 'success']);
            $this->fail('Expected WalletSettlementException for success after reversal.');
        } catch (WalletSettlementException $e) {
            $this->assertSame('order_already_reversed', $e->reasonCode);
            $this->assertSame(409, $e->httpStatus);
        }

        // Now verify duplicate success and late failure rejection on a successful order.
        $this->mockProvider->setDefaultOutcome(VtuProviderInterface::OUTCOME_SUCCESS);
        $okRes = $this->postJson('/api/v1/vtu/orders/data', [
            'transaction_pin' => '1234',
            'product_code' => 'MTN-SME-1GB',
            'phone' => '08031234567',
        ], ['Idempotency-Key' => 'idem-dup-cb-2']);
        $okRes->assertStatus(201);
        $okRef = $okRes->json('data.order.reference');

        // Duplicate success callback is harmless no-op.
        $service->applyProviderOutcome($okRef, ['status' => 'success']);
        $this->assertSame(65000, $fixtures['wallet']->fresh()->available_balance_kobo);

        // Late failure callback cannot refund an already successful order.
        try {
            $service->applyProviderOutcome($okRef, ['status' => 'failed']);
            $this->fail('Expected WalletSettlementException for refund on successful order.');
        } catch (WalletSettlementException $e) {
            $this->assertSame('order_already_successful', $e->reasonCode);
            $this->assertSame(409, $e->httpStatus);
        }
        $this->assertSame(65000, $fixtures['wallet']->fresh()->available_balance_kobo);
    }

    public function test_cross_user_order_access_is_blocked(): void
    {
        $this->seedCatalog();
        $userA = $this->createUserWithWallet(['available_balance_kobo' => 100000]);
        $userB = $this->createUserWithWallet(['available_balance_kobo' => 100000]);

        Sanctum::actingAs($userA['user']);
        $created = $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 500,
        ], ['Idempotency-Key' => 'idem-owner-a-1']);
        $created->assertStatus(201);
        $refA = $created->json('data.order.reference');

        // Owner can view order in list and detail
        $this->getJson('/api/v1/vtu/orders')->assertStatus(200)->assertJsonPath('data.total', 1);
        $this->getJson("/api/v1/vtu/orders/{$refA}")->assertStatus(200)->assertJsonPath('data.reference', $refA);

        // Other user sees empty list and gets 403 on User A's order reference
        Sanctum::actingAs($userB['user']);
        $this->getJson('/api/v1/vtu/orders')->assertStatus(200)->assertJsonPath('data.total', 0);
        $this->getJson("/api/v1/vtu/orders/{$refA}")
            ->assertStatus(403)
            ->assertJson(['success' => false, 'reason' => 'ownership_mismatch']);

        // Unknown order returns 404
        $this->getJson('/api/v1/vtu/orders/DMS-AIR-UNKNOWN-999')
            ->assertStatus(404)
            ->assertJson(['reason' => 'order_not_found']);
    }

    public function test_concurrent_purchase_protection_prevents_overdraft_and_holds_no_db_lock_during_provider_call(): void
    {
        $this->seedCatalog();
        // User has ₦1,000 (100000 kobo) and tries two concurrent ₦700 (70000 kobo) purchases.
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 100000]);
        $baselineTxLevel = DB::transactionLevel();
        $secondAttemptResponse = null;
        $inFlightTriggered = false;

        $this->mockProvider->usingPurchaseHandler(function (array $req) use ($baselineTxLevel, &$inFlightTriggered, &$secondAttemptResponse): array {
            // Prove no DB transaction lock is open during external provider dispatch.
            if (DB::transactionLevel() !== $baselineTxLevel) {
                throw new LogicException('DB transaction must not remain open during external VTU provider HTTP call.');
            }

            // Simulate second concurrent purchase arriving while first provider call is in-flight.
            if (! $inFlightTriggered) {
                $inFlightTriggered = true;
                $secondAttemptResponse = $this->postJson('/api/v1/vtu/orders/airtime', [
                    'transaction_pin' => '1234',
                    'network' => 'MTN',
                    'phone' => '08031234567',
                    'amount' => 700,
                ], ['Idempotency-Key' => 'idem-concurrent-2']);
            }

            return [
                'status' => 'success',
                'provider_reference' => 'PRV-CONC-1',
            ];
        });

        Sanctum::actingAs($fixtures['user']);

        $firstResponse = $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 700,
        ], ['Idempotency-Key' => 'idem-concurrent-1']);

        // First purchase succeeds; second concurrent purchase sees ₦300 left and fails cleanly without negative balance.
        $firstResponse->assertStatus(201);
        $secondAttemptResponse->assertStatus(422)->assertJson(['reason' => 'insufficient_balance']);

        $wallet = $fixtures['wallet']->fresh();
        $this->assertSame(30000, $wallet->available_balance_kobo);
        $this->assertSame(30000, $wallet->ledger_balance_kobo);
        $this->assertSame(1, VtuOrder::count());
        $this->assertSame(1, WalletTransaction::count());
        $this->assertCount(1, $this->mockProvider->recordedRequests);
    }

    public function test_purchase_endpoints_enforce_rate_limiting(): void
    {
        config()->set('services.vtu.purchase_rate_limit_per_minute', 2);
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 500000]);

        RateLimiter::clear('vtu-purchase|' . $fixtures['user']->id);
        Sanctum::actingAs($fixtures['user']);

        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 100,
        ], ['Idempotency-Key' => 'idem-rl-1'])->assertStatus(201);

        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 100,
        ], ['Idempotency-Key' => 'idem-rl-2'])->assertStatus(201);

        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08031234567',
            'amount' => 100,
        ], ['Idempotency-Key' => 'idem-rl-3'])->assertStatus(429);

        $this->assertCount(2, $this->mockProvider->recordedRequests);
    }
}
