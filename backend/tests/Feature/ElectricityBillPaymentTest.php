<?php

namespace Tests\Feature;

use App\Contracts\Integrations\ElectricityProviderInterface;
use App\Exceptions\WalletSettlementException;
use App\Models\ElectricityOrder;
use App\Models\ElectricityProvider;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\Electricity\ElectricityBillService;
use App\Services\Electricity\MockElectricityProvider;
use App\Services\Electricity\NullElectricityProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use LogicException;
use Tests\TestCase;

class ElectricityBillPaymentTest extends TestCase
{
    use RefreshDatabase;

    private MockElectricityProvider $mockProvider;

    protected function setUp(): void
    {
        parent::setUp();

        // Hard safety guard: execute migration and tests ONLY on isolated in-memory SQLite.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.electricity', [
            'driver' => 'mock',
            'base_url' => null,
            'api_key' => null,
            'secret_key' => null,
            'webhook_secret' => null,
            'timeout' => 25,
            'purchase_rate_limit_per_minute' => 10,
            'validate_rate_limit_per_minute' => 20,
            'read_rate_limit_per_minute' => 60,
        ]);

        $this->mockProvider = new MockElectricityProvider();
        $this->app->instance(ElectricityProviderInterface::class, $this->mockProvider);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(array $overrides = []): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => $overrides['full_name'] ?? 'Electricity Test User',
            'email' => $overrides['email'] ?? "elec-{$suffix}@danmusa.test",
            'phone' => $overrides['phone'] ?? ('080' . random_int(10000000, 99999999)),
            'password' => 'TestPass123!',
            'transaction_pin_hash' => bcrypt('1234'),
            'role' => 'customer',
            'status' => $overrides['user_status'] ?? 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $available = $overrides['available_balance_kobo'] ?? 500000;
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
     * @return array{kedco: ElectricityProvider, aedc: ElectricityProvider, prepaid_only: ElectricityProvider, inactive: ElectricityProvider}
     */
    private function seedDiscos(): array
    {
        $kedco = ElectricityProvider::create([
            'code' => 'KEDCO',
            'name' => 'KEDCO — Kano & Katsina Electricity',
            'short_name' => 'KEDCO',
            'states_covered' => 'Katsina, Kano, Jigawa',
            'provider_code' => 'SECRET-AGG-KEDCO',
            'supports_prepaid' => true,
            'supports_postpaid' => true,
            'min_amount_kobo' => 100000,
            'max_amount_kobo' => 25000000,
            'service_fee_kobo' => 10000,
            'active' => true,
        ]);

        $aedc = ElectricityProvider::create([
            'code' => 'AEDC',
            'name' => 'AEDC — Abuja Electricity Distribution',
            'short_name' => 'AEDC',
            'states_covered' => 'FCT, Niger, Kogi, Nasarawa',
            'provider_code' => 'SECRET-AGG-AEDC',
            'supports_prepaid' => true,
            'supports_postpaid' => true,
            'min_amount_kobo' => 100000,
            'max_amount_kobo' => 25000000,
            'service_fee_kobo' => 10000,
            'active' => true,
        ]);

        $prepaidOnly = ElectricityProvider::create([
            'code' => 'IKEDC',
            'name' => 'IKEDC — Ikeja Electric',
            'short_name' => 'IKEDC',
            'states_covered' => 'Lagos Mainland',
            'provider_code' => 'SECRET-AGG-IKEDC',
            'supports_prepaid' => true,
            'supports_postpaid' => false,
            'min_amount_kobo' => 100000,
            'max_amount_kobo' => 25000000,
            'service_fee_kobo' => 10000,
            'active' => true,
        ]);

        $inactive = ElectricityProvider::create([
            'code' => 'YEDC',
            'name' => 'YEDC — Yola Electricity',
            'short_name' => 'YEDC',
            'states_covered' => 'Adamawa, Borno, Taraba, Yobe',
            'provider_code' => 'SECRET-AGG-YEDC',
            'supports_prepaid' => true,
            'supports_postpaid' => true,
            'min_amount_kobo' => 100000,
            'max_amount_kobo' => 25000000,
            'service_fee_kobo' => 10000,
            'active' => false,
        ]);

        return [
            'kedco' => $kedco,
            'aedc' => $aedc,
            'prepaid_only' => $prepaidOnly,
            'inactive' => $inactive,
        ];
    }

    public function test_null_provider_fails_closed_and_mock_supports_balance(): void
    {
        $null = new NullElectricityProvider();
        $this->assertSame('null', $null->providerName());
        $this->assertFalse($null->supportsBalanceEnquiry());
        $this->assertNull($null->getBalance());

        $this->assertTrue($this->mockProvider->supportsBalanceEnquiry());
        $this->assertSame(['balance_kobo' => 25000000, 'currency' => 'NGN'], $this->mockProvider->getBalance());
    }

    public function test_listing_electricity_providers_requires_auth_and_hides_inactive_and_internal_codes(): void
    {
        $this->seedDiscos();

        $this->getJson('/api/v1/electricity/providers')->assertStatus(401);

        $fixtures = $this->createUserWithWallet();
        Sanctum::actingAs($fixtures['user']);

        $res = $this->getJson('/api/v1/electricity/providers');
        $res->assertStatus(200)
            ->assertJson(['success' => true])
            ->assertJsonCount(3, 'data');

        $this->assertStringNotContainsString('SECRET-AGG', (string) $res->getContent());
        $this->assertStringNotContainsString('YEDC', (string) $res->getContent());
    }

    public function test_meter_validation_supports_prepaid_postpaid_and_rejects_invalid_cases(): void
    {
        $this->seedDiscos();
        $fixtures = $this->createUserWithWallet();
        Sanctum::actingAs($fixtures['user']);

        // Valid prepaid meter
        $prepaid = $this->postJson('/api/v1/electricity/meters/validate', [
            'disco_code' => 'kedco',
            'meter_number' => '4502 9811 402',
            'meter_type' => 'Prepaid',
        ]);
        $prepaid->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => [
                    'valid' => true,
                    'disco_code' => 'KEDCO',
                    'meter_number' => '45029811402',
                    'meter_type' => 'prepaid',
                    'customer_name' => 'IBRAHIM MUSA DANJUMA',
                    'service_fee_kobo' => 10000,
                ],
            ]);

        // Valid postpaid meter
        $this->postJson('/api/v1/electricity/meters/validate', [
            'disco_code' => 'AEDC',
            'meter_number' => '1029384756',
            'meter_type' => 'postpaid',
        ])->assertStatus(200)->assertJsonPath('data.meter_type', 'postpaid');

        // Unsupported meter type on prepaid-only DisCo
        $this->postJson('/api/v1/electricity/meters/validate', [
            'disco_code' => 'IKEDC',
            'meter_number' => '1029384756',
            'meter_type' => 'postpaid',
        ])->assertStatus(422)->assertJson(['reason' => 'meter_type_unsupported']);

        // Inactive DisCo
        $this->postJson('/api/v1/electricity/meters/validate', [
            'disco_code' => 'YEDC',
            'meter_number' => '1029384756',
            'meter_type' => 'prepaid',
        ])->assertStatus(422)->assertJson(['reason' => 'disco_unavailable']);

        // Malformed meter number
        $this->postJson('/api/v1/electricity/meters/validate', [
            'disco_code' => 'KEDCO',
            'meter_number' => '123',
            'meter_type' => 'prepaid',
        ])->assertStatus(422);

        // Provider reports invalid meter
        $this->mockProvider->usingVerifyHandler(fn () => [
            'valid' => false,
            'message' => 'Meter number not found at DisCo.',
        ]);
        $this->postJson('/api/v1/electricity/meters/validate', [
            'disco_code' => 'KEDCO',
            'meter_number' => '99999999999',
            'meter_type' => 'prepaid',
        ])->assertStatus(422)->assertJson(['reason' => 'invalid_meter']);
    }

    public function test_successful_prepaid_purchase_generates_token_and_never_touches_vtu_orders(): void
    {
        $this->seedDiscos();
        $fixtures = $this->createUserWithWallet([
            'available_balance_kobo' => 500000,
            'locked_balance_kobo' => 50000,
        ]);

        // Provider response includes sensitive keys that must never leak.
        $this->mockProvider->usingVendHandler(fn () => [
            'status' => 'delivered',
            'provider_reference' => 'DISCO-PRE-7788',
            'token' => '4829-1034-8821-7740-2918',
            'units' => '22.22 kWh',
            'message' => 'Prepaid token generated',
            'api_key' => 'elec_secret_must_strip',
            'access_token' => 'elec_bearer_must_strip',
        ]);

        Sanctum::actingAs($fixtures['user']);

        // Client attempts to inject fee=0 and bogus customer_name; server ignores them.
        $response = $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 2000,
            'customer_phone' => '+2348031234567',
            'fee_kobo' => 0,
            'customer_name' => 'Spoofed Name',
        ], ['Idempotency-Key' => 'idem-elc-prepaid-1']);

        $response->assertStatus(201)
            ->assertJson([
                'success' => true,
                'data' => [
                    'refunded' => false,
                    'reversal_reference' => null,
                    'order' => [
                        'disco_code' => 'KEDCO',
                        'meter_number' => '45029811402',
                        'meter_type' => 'prepaid',
                        'customer_name' => 'IBRAHIM MUSA DANJUMA',
                        'customer_phone' => '08031234567',
                        'amount_kobo' => 200000,
                        'fee_kobo' => 10000,
                        'total_charged_kobo' => 210000,
                        'status' => ElectricityOrder::STATUS_SUCCESSFUL,
                        'has_token' => true,
                        'units' => '22.22 kWh',
                        'reconciliation_required' => false,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 290000,
                        'ledger_balance_kobo' => 340000,
                        'locked_balance_kobo' => 50000,
                    ],
                ],
            ]);

        $response->assertJsonMissingPath('data.order.token');
        $this->assertStringNotContainsString('4829-1034-8821-7740-2918', (string) $response->getContent());

        $this->getJson('/api/v1/electricity/orders/' . $response->json('data.order.reference'))
            ->assertOk()
            ->assertJsonPath('data.token', '4829-1034-8821-7740-2918');

        $rawBody = (string) $response->getContent();
        $this->assertStringNotContainsString('elec_secret_must_strip', $rawBody);
        $this->assertStringNotContainsString('elec_bearer_must_strip', $rawBody);

        $order = ElectricityOrder::firstOrFail();
        $this->assertStringStartsWith('DMS-ELC-', $order->reference);
        $this->assertNotNull($order->debit_transaction_id);
        $this->assertNull($order->reversal_transaction_id);

        // Verify immutable debit ledger entry and ZERO leakage into VTU orders table.
        $this->assertSame(1, WalletTransaction::count());
        $tx = WalletTransaction::firstOrFail();
        $this->assertSame($order->debit_transaction_id, $tx->id);
        $this->assertSame($order->reference, $tx->reference);
        $this->assertSame(WalletTransaction::DIRECTION_DEBIT, $tx->direction);
        $this->assertSame(WalletTransaction::SOURCE_VTU_BILL, $tx->source);
        $this->assertNull($tx->related_order_id);
        $this->assertSame(210000, $tx->amount_kobo);

        $this->assertSame(0, VtuOrder::count());
        $this->getJson('/api/v1/vtu/orders')->assertStatus(200)->assertJsonPath('data.total', 0);
    }

    public function test_successful_postpaid_bill_payment_completes_without_token(): void
    {
        $this->seedDiscos();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 500000]);
        Sanctum::actingAs($fixtures['user']);

        $res = $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'AEDC',
            'meter_number' => '1029384756',
            'meter_type' => 'postpaid',
            'amount' => 3000,
        ], ['Idempotency-Key' => 'idem-elc-postpaid-1']);

        $res->assertStatus(201)
            ->assertJson([
                'success' => true,
                'data' => [
                    'order' => [
                        'disco_code' => 'AEDC',
                        'meter_type' => 'postpaid',
                        'amount_kobo' => 300000,
                        'fee_kobo' => 10000,
                        'total_charged_kobo' => 310000,
                        'status' => ElectricityOrder::STATUS_SUCCESSFUL,
                        'has_token' => false,
                        'units' => null,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 190000,
                    ],
                ],
            ]);
    }

    public function test_prepaid_provider_success_without_token_is_downgraded_to_pending_for_reconciliation(): void
    {
        $this->seedDiscos();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 500000]);
        $this->mockProvider->usingVendHandler(fn () => [
            'status' => 'success',
            'provider_reference' => 'DISCO-NOTOKEN-1',
            'token' => null,
            'message' => 'Reported ok without token',
        ]);

        Sanctum::actingAs($fixtures['user']);

        $res = $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 1500,
        ], ['Idempotency-Key' => 'idem-elc-notoken-1']);

        // Never falsely mark Successful without a prepaid token, and never auto-refund blindly!
        $res->assertStatus(202)
            ->assertJson([
                'success' => true,
                'data' => [
                    'refunded' => false,
                    'order' => [
                        'status' => ElectricityOrder::STATUS_PENDING,
                        'has_token' => false,
                        'reconciliation_required' => true,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 340000,
                    ],
                ],
            ]);

        $this->assertSame(1, WalletTransaction::count());
    }

    public function test_insufficient_balance_invalid_limits_and_ineligible_accounts_are_rejected(): void
    {
        $this->seedDiscos();

        // Low balance (₦1,050 available < ₦1,000 + ₦100 fee = ₦1,100 total)
        $lowBal = $this->createUserWithWallet(['available_balance_kobo' => 105000]);
        Sanctum::actingAs($lowBal['user']);

        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'idem-elc-low-1'])
            ->assertStatus(422)
            ->assertJson(['reason' => 'insufficient_balance']);

        // Below DisCo minimum (₦999 < ₦1,000) and above max (₦250,001 > ₦250,000)
        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 999,
        ], ['Idempotency-Key' => 'idem-elc-min-1'])
            ->assertStatus(422)
            ->assertJson(['reason' => 'amount_below_minimum']);

        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 250001,
        ], ['Idempotency-Key' => 'idem-elc-max-1'])
            ->assertStatus(422)
            ->assertJson(['reason' => 'amount_above_maximum']);

        // Suspended user and frozen wallet rejected with 403
        $suspended = $this->createUserWithWallet(['user_status' => 'Suspended']);
        Sanctum::actingAs($suspended['user']);
        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'idem-elc-susp-1'])
            ->assertStatus(403)
            ->assertJson(['reason' => 'user_not_eligible']);

        $frozen = $this->createUserWithWallet(['wallet_status' => 'frozen']);
        Sanctum::actingAs($frozen['user']);
        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'idem-elc-froz-1'])
            ->assertStatus(403)
            ->assertJson(['reason' => 'wallet_not_active']);

        $this->assertCount(0, $this->mockProvider->recordedRequests);
        $this->assertSame(0, ElectricityOrder::count());
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_duplicate_idempotency_requests_replay_and_conflicting_payload_returns_409(): void
    {
        $this->seedDiscos();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 500000]);
        Sanctum::actingAs($fixtures['user']);

        // Missing key rejected with 400
        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 1000,
        ])->assertStatus(400);

        $first = $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'idem-elc-dup-1']);
        $first->assertStatus(201);

        // Identical retry replays 201 without calling provider again or double-debiting
        $second = $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'idem-elc-dup-1']);
        $second->assertStatus(201)
            ->assertHeader('Idempotency-Replayed', 'true')
            ->assertExactJson($first->json());

        // Same key with different amount rejected with 409
        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 2000,
        ], ['Idempotency-Key' => 'idem-elc-dup-1'])->assertStatus(409);

        // 1 verify_meter + 1 vend_electricity total
        $this->assertCount(2, $this->mockProvider->recordedRequests);
        $this->assertSame(390000, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(1, ElectricityOrder::count());
        $this->assertSame(1, WalletTransaction::count());
    }

    public function test_confirmed_failure_refunds_atomically_and_blocks_duplicate_refunds(): void
    {
        $this->seedDiscos();
        $fixtures = $this->createUserWithWallet([
            'available_balance_kobo' => 500000,
            'locked_balance_kobo' => 20000,
        ]);
        $this->mockProvider->setDefaultVendOutcome(ElectricityProviderInterface::OUTCOME_FAILED);

        Sanctum::actingAs($fixtures['user']);

        $first = $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 2000,
        ], ['Idempotency-Key' => 'idem-elc-fail-1']);

        $first->assertStatus(502)
            ->assertJson([
                'success' => false,
                'data' => [
                    'refunded' => true,
                    'order' => [
                        'status' => ElectricityOrder::STATUS_REVERSED,
                        'refunded' => true,
                        'has_token' => false,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 500000,
                        'ledger_balance_kobo' => 520000,
                        'locked_balance_kobo' => 20000,
                    ],
                ],
            ]);

        $orderRef = $first->json('data.order.reference');
        $reversalRef = $first->json('data.reversal_reference');
        $this->assertSame('REV-' . $orderRef, $reversalRef);

        $order = ElectricityOrder::where('reference', $orderRef)->firstOrFail();
        $this->assertNotNull($order->debit_transaction_id);
        $this->assertNotNull($order->reversal_transaction_id);
        $this->assertSame(2, WalletTransaction::count());

        // Duplicate idempotency retry replays cached 502 without re-debiting or re-refunding
        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 2000,
        ], ['Idempotency-Key' => 'idem-elc-fail-1'])
            ->assertStatus(502)
            ->assertHeader('Idempotency-Replayed', 'true')
            ->assertExactJson($first->json());

        // Duplicate failure callback via service never double-refunds
        $service = $this->app->make(ElectricityBillService::class);
        $service->applyProviderOutcome($orderRef, ['status' => 'failed', 'message' => 'Duplicate callback']);
        $this->assertSame(500000, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(2, WalletTransaction::count());

        // Late success callback on already reversed order rejected with 409
        try {
            $service->applyProviderOutcome($orderRef, ['status' => 'success', 'token' => '1111-2222-3333-4444-5555']);
            $this->fail('Expected 409 when marking reversed order successful.');
        } catch (WalletSettlementException $e) {
            $this->assertSame('order_already_reversed', $e->reasonCode);
            $this->assertSame(409, $e->httpStatus);
        }
    }

    public function test_uncertain_timeout_stays_pending_without_refund_and_reconciles_cleanly(): void
    {
        $this->seedDiscos();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 500000]);
        $this->mockProvider->setDefaultVendOutcome('timeout');

        Sanctum::actingAs($fixtures['user']);

        $res = $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 2000,
        ], ['Idempotency-Key' => 'idem-elc-timeout-1']);

        $res->assertStatus(202)
            ->assertJson([
                'success' => true,
                'data' => [
                    'refunded' => false,
                    'reversal_reference' => null,
                    'order' => [
                        'status' => ElectricityOrder::STATUS_PENDING,
                        'reconciliation_required' => true,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 290000,
                    ],
                ],
            ]);

        $orderRef = $res->json('data.order.reference');
        $this->assertSame(1, WalletTransaction::count());
        $this->assertSame(0, WalletTransaction::where('source', WalletTransaction::SOURCE_ORDER_REVERSAL)->count());

        // Retry with same Idempotency-Key replays 202 without double-debiting
        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 2000,
        ], ['Idempotency-Key' => 'idem-elc-timeout-1'])
            ->assertStatus(202)
            ->assertHeader('Idempotency-Replayed', 'true');
        $this->assertSame(290000, $fixtures['wallet']->fresh()->available_balance_kobo);

        // Later reconciliation resolves to Successful with prepaid token once DisCo confirms
        $this->mockProvider->usingStatusHandler(fn () => [
            'status' => 'success',
            'provider_reference' => 'DISCO-RECON-99',
            'token' => '9911-2233-4455-6677-8899',
            'units' => '18.50 kWh',
        ]);
        $reconciled = $this->app->make(ElectricityBillService::class)->reconcileOrder($orderRef);
        $this->assertSame(ElectricityOrder::STATUS_SUCCESSFUL, $reconciled['order']->status);
        $this->assertSame('9911-2233-4455-6677-8899', $reconciled['order']->token);
        $this->assertFalse($reconciled['order']->reconciliation_required);
        $this->assertSame(290000, $fixtures['wallet']->fresh()->available_balance_kobo);
    }

    public function test_cross_user_order_access_is_blocked(): void
    {
        $this->seedDiscos();
        $userA = $this->createUserWithWallet(['available_balance_kobo' => 500000]);
        $userB = $this->createUserWithWallet(['available_balance_kobo' => 500000]);

        Sanctum::actingAs($userA['user']);
        $created = $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'idem-elc-owner-a']);
        $created->assertStatus(201);
        $refA = $created->json('data.order.reference');

        $this->getJson('/api/v1/electricity/orders')->assertStatus(200)->assertJsonPath('data.total', 1);
        $this->getJson("/api/v1/electricity/orders/{$refA}")->assertStatus(200)->assertJsonPath('data.reference', $refA);

        Sanctum::actingAs($userB['user']);
        $this->getJson('/api/v1/electricity/orders')->assertStatus(200)->assertJsonPath('data.total', 0);
        $this->getJson("/api/v1/electricity/orders/{$refA}")
            ->assertStatus(403)
            ->assertJson(['success' => false, 'reason' => 'ownership_mismatch']);

        $this->getJson('/api/v1/electricity/orders/DMS-ELC-UNKNOWN-999')
            ->assertStatus(404)
            ->assertJson(['reason' => 'order_not_found']);
    }

    public function test_concurrent_purchase_protection_prevents_overdraft_and_holds_no_db_lock_during_vend(): void
    {
        $this->seedDiscos();
        // Balance ₦3,500 (350000 kobo); two concurrent ₦2,000 + ₦100 fee (210000 kobo each) attempts.
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 350000]);
        $baselineTxLevel = DB::transactionLevel();
        $secondResponse = null;
        $inFlightTriggered = false;

        $this->mockProvider->usingVendHandler(function (array $req) use ($baselineTxLevel, &$inFlightTriggered, &$secondResponse): array {
            if (DB::transactionLevel() !== $baselineTxLevel) {
                throw new LogicException('DB transaction must not remain open during external electricity vending.');
            }

            if (! $inFlightTriggered) {
                $inFlightTriggered = true;
                $secondResponse = $this->postJson('/api/v1/electricity/orders', [
                    'transaction_pin' => '1234',
                    'disco_code' => 'KEDCO',
                    'meter_number' => '45029811402',
                    'meter_type' => 'prepaid',
                    'amount' => 2000,
                ], ['Idempotency-Key' => 'idem-elc-conc-2']);
            }

            return [
                'status' => 'success',
                'provider_reference' => 'DISCO-CONC-1',
                'token' => '1234-5678-9012-3456-7890',
                'units' => '10.00 kWh',
            ];
        });

        Sanctum::actingAs($fixtures['user']);

        $firstResponse = $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 2000,
        ], ['Idempotency-Key' => 'idem-elc-conc-1']);

        $firstResponse->assertStatus(201);
        $secondResponse->assertStatus(422)->assertJson(['reason' => 'insufficient_balance']);

        $wallet = $fixtures['wallet']->fresh();
        $this->assertSame(140000, $wallet->available_balance_kobo);
        $this->assertSame(140000, $wallet->ledger_balance_kobo);
        $this->assertSame(1, ElectricityOrder::count());
        $this->assertSame(1, WalletTransaction::count());
    }

    public function test_electricity_endpoints_enforce_rate_limiting(): void
    {
        config()->set('services.electricity.purchase_rate_limit_per_minute', 2);
        config()->set('services.electricity.validate_rate_limit_per_minute', 2);

        $this->seedDiscos();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 1000000]);

        RateLimiter::clear('electricity-purchase|' . $fixtures['user']->id);
        RateLimiter::clear('electricity-validate|' . $fixtures['user']->id);
        Sanctum::actingAs($fixtures['user']);

        $this->postJson('/api/v1/electricity/meters/validate', [
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
        ])->assertStatus(200);
        $this->postJson('/api/v1/electricity/meters/validate', [
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
        ])->assertStatus(200);
        $this->postJson('/api/v1/electricity/meters/validate', [
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
        ])->assertStatus(429);

        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'idem-elc-rl-1'])->assertStatus(201);
        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'idem-elc-rl-2'])->assertStatus(201);
        $this->postJson('/api/v1/electricity/orders', [
            'transaction_pin' => '1234',
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'idem-elc-rl-3'])->assertStatus(429);
    }
}
