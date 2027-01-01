<?php

namespace Tests\Feature;

use App\Contracts\Integrations\CableTvProviderInterface;
use App\Exceptions\WalletSettlementException;
use App\Models\CableTvOrder;
use App\Models\CableTvPackage;
use App\Models\CableTvProvider;
use App\Models\ElectricityOrder;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\CableTv\CableTvService;
use App\Services\CableTv\MockCableTvProvider;
use App\Services\CableTv\NullCableTvProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use LogicException;
use Tests\TestCase;

class CableTvSubscriptionTest extends TestCase
{
    use RefreshDatabase;

    private MockCableTvProvider $mockProvider;

    protected function setUp(): void
    {
        parent::setUp();

        // Hard safety guard: run migrations and tests strictly on isolated SQLite :memory:.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.cable_tv', [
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

        $this->mockProvider = new MockCableTvProvider();
        $this->app->instance(CableTvProviderInterface::class, $this->mockProvider);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(array $overrides = []): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => $overrides['full_name'] ?? 'Cable TV Test User',
            'email' => $overrides['email'] ?? "cable-{$suffix}@danmusa.test",
            'phone' => $overrides['phone'] ?? ('080' . random_int(10000000, 99999999)),
            'password' => 'TestPass123!',
            'transaction_pin_hash' => bcrypt('1234'),
            'role' => 'customer',
            'status' => $overrides['user_status'] ?? 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $available = $overrides['available_balance_kobo'] ?? 5000000;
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
     * @return array<string, mixed>
     */
    private function seedCatalog(): array
    {
        $dstv = CableTvProvider::create([
            'code' => CableTvProvider::CODE_DSTV,
            'name' => 'DStv Nigeria',
            'short_name' => 'DStv',
            'provider_code' => 'SECRET-VENDOR-DSTV',
            'supports_renewal' => true,
            'supports_bouquet_change' => true,
            'service_fee_kobo' => 10000,
            'active' => true,
        ]);

        $gotv = CableTvProvider::create([
            'code' => CableTvProvider::CODE_GOTV,
            'name' => 'GOtv Nigeria',
            'short_name' => 'GOtv',
            'provider_code' => 'SECRET-VENDOR-GOTV',
            'supports_renewal' => true,
            'supports_bouquet_change' => true,
            'service_fee_kobo' => 10000,
            'active' => true,
        ]);

        $startimes = CableTvProvider::create([
            'code' => CableTvProvider::CODE_STARTIMES,
            'name' => 'StarTimes Nigeria',
            'short_name' => 'StarTimes',
            'provider_code' => 'SECRET-VENDOR-STARTIMES',
            'supports_renewal' => true,
            'supports_bouquet_change' => true,
            'service_fee_kobo' => 10000,
            'active' => true,
        ]);

        $dstvCompact = CableTvPackage::create([
            'cable_tv_provider_id' => $dstv->id,
            'code' => 'DSTV-COMPACT',
            'name' => 'DStv Compact',
            'provider_package_code' => 'SECRET-BOUQUET-DSTV-CMP',
            'duration_months' => 1,
            'validity_days' => 30,
            'price_kobo' => 1570000,
            'fee_kobo' => null,
            'description' => '130+ Channels',
            'active' => true,
        ]);

        $gotvMax = CableTvPackage::create([
            'cable_tv_provider_id' => $gotv->id,
            'code' => 'GOTV-MAX',
            'name' => 'GOtv Max',
            'provider_package_code' => 'SECRET-BOUQUET-GOTV-MAX',
            'duration_months' => 1,
            'validity_days' => 30,
            'price_kobo' => 720000,
            'fee_kobo' => null,
            'description' => '80+ Channels',
            'active' => true,
        ]);

        $startimesClassic = CableTvPackage::create([
            'cable_tv_provider_id' => $startimes->id,
            'code' => 'STARTIMES-CLASSIC',
            'name' => 'StarTimes Classic',
            'provider_package_code' => 'SECRET-BOUQUET-ST-CLS',
            'duration_months' => 1,
            'validity_days' => 30,
            'price_kobo' => 550000,
            'fee_kobo' => 5000,
            'description' => '100+ Channels',
            'active' => true,
        ]);

        $inactivePkg = CableTvPackage::create([
            'cable_tv_provider_id' => $gotv->id,
            'code' => 'GOTV-DISCONTINUED',
            'name' => 'GOtv Legacy',
            'provider_package_code' => 'SECRET-BOUQUET-OLD',
            'duration_months' => 1,
            'validity_days' => 30,
            'price_kobo' => 100000,
            'fee_kobo' => 0,
            'active' => false,
        ]);

        return [
            'dstv' => $dstv,
            'gotv' => $gotv,
            'startimes' => $startimes,
            'dstv_compact' => $dstvCompact,
            'gotv_max' => $gotvMax,
            'startimes_classic' => $startimesClassic,
            'inactive_pkg' => $inactivePkg,
        ];
    }

    public function test_null_provider_fails_closed_and_mock_supports_balance(): void
    {
        $null = new NullCableTvProvider();
        $this->assertSame('null', $null->providerName());
        $this->assertFalse($null->supportsBalanceEnquiry());
        $this->assertNull($null->getBalance());

        $this->assertTrue($this->mockProvider->supportsBalanceEnquiry());
        $this->assertSame(['balance_kobo' => 30000000, 'currency' => 'NGN'], $this->mockProvider->getBalance());
    }

    public function test_provider_and_package_listing_requires_auth_and_hides_inactive_and_vendor_codes(): void
    {
        $this->seedCatalog();

        $this->getJson('/api/v1/cable-tv/providers')->assertStatus(401);
        $this->getJson('/api/v1/cable-tv/packages')->assertStatus(401);

        $fixtures = $this->createUserWithWallet();
        Sanctum::actingAs($fixtures['user']);

        $providers = $this->getJson('/api/v1/cable-tv/providers');
        $providers->assertStatus(200)->assertJsonCount(3, 'data');
        $this->assertStringNotContainsString('SECRET-VENDOR', (string) $providers->getContent());

        // Active packages only (hides GOTV-DISCONTINUED and vendor bouquet codes)
        $packages = $this->getJson('/api/v1/cable-tv/packages');
        $packages->assertStatus(200)->assertJsonCount(3, 'data');
        $this->assertStringNotContainsString('SECRET-BOUQUET', (string) $packages->getContent());
        $this->assertStringNotContainsString('GOTV-DISCONTINUED', (string) $packages->getContent());

        // Provider filter works and rejects unsupported provider code
        $gotvPackages = $this->getJson('/api/v1/cable-tv/packages?provider_code=GOTV');
        $gotvPackages->assertStatus(200)
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.code', 'GOTV-MAX')
            ->assertJsonPath('data.0.price_kobo', 720000)
            ->assertJsonPath('data.0.fee_kobo', 10000)
            ->assertJsonPath('data.0.total_price_kobo', 730000);

        $this->getJson('/api/v1/cable-tv/packages?provider_code=UNKNOWN')->assertStatus(422);
    }

    public function test_smartcard_validation_works_for_dstv_gotv_startimes_and_rejects_invalid(): void
    {
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet();
        Sanctum::actingAs($fixtures['user']);

        foreach ([
            ['DSTV', '1049283746', 'DStv Compact'],
            ['GOTV', '7029183412', 'GOtv Max'],
            ['STARTIMES', '02193847561', 'StarTimes Classic'],
        ] as [$code, $card, $expectedBouquet]) {
            $this->postJson('/api/v1/cable-tv/validate', [
                'provider_code' => $code,
                'smartcard_number' => $card,
            ])->assertStatus(200)
                ->assertJson([
                    'success' => true,
                    'data' => [
                        'valid' => true,
                        'provider_code' => $code,
                        'smartcard_number' => $card,
                        'customer_name' => 'AMINU BELLO KATSINA',
                        'current_bouquet' => $expectedBouquet,
                    ],
                ]);
        }

        // Malformed smartcard rejected
        $this->postJson('/api/v1/cable-tv/validate', [
            'provider_code' => 'DSTV',
            'smartcard_number' => '123',
        ])->assertStatus(422);

        // Provider reports invalid smartcard
        $this->mockProvider->usingVerifyHandler(fn () => [
            'valid' => false,
            'message' => 'Smartcard number not found.',
        ]);
        $this->postJson('/api/v1/cable-tv/validate', [
            'provider_code' => 'GOTV',
            'smartcard_number' => '9999999999',
        ])->assertStatus(422)->assertJson(['reason' => 'invalid_smartcard']);
    }

    public function test_successful_purchases_across_dstv_gotv_startimes_with_no_cross_domain_leakage(): void
    {
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet([
            'available_balance_kobo' => 5000000,
            'locked_balance_kobo' => 40000,
        ]);

        // Ensure sensitive keys from upstream response are stripped.
        $this->mockProvider->usingVendHandler(fn (array $req) => [
            'status' => 'delivered',
            'provider_reference' => 'PRV-CBL-' . substr(md5($req['reference']), 0, 8),
            'message' => 'Bouquet activated',
            'api_key' => 'cable_secret_must_strip',
            'bearer_token' => 'cable_token_must_strip',
        ]);

        Sanctum::actingAs($fixtures['user']);

        // 1. DStv (1 month, change bouquet — client tries spoofing amount=1 & customer_name)
        $dstvRes = $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'DSTV',
            'package_code' => 'DSTV-COMPACT',
            'smartcard_number' => '1049283746',
            'subscription_type' => 'change',
            'amount' => 1,
            'price_kobo' => 1,
            'customer_name' => 'Spoofed Name',
            'customer_phone' => '+2348031234567',
        ], ['Idempotency-Key' => 'idem-cbl-dstv-1']);

        $dstvRes->assertStatus(201)
            ->assertJson([
                'success' => true,
                'data' => [
                    'refunded' => false,
                    'order' => [
                        'provider_code' => 'DSTV',
                        'package_code' => 'DSTV-COMPACT',
                        'subscription_type' => 'change',
                        'duration_months' => 1,
                        'customer_name' => 'AMINU BELLO KATSINA',
                        'customer_phone' => '08031234567',
                        'amount_kobo' => 1570000,
                        'fee_kobo' => 10000,
                        'total_charged_kobo' => 1580000,
                        'status' => CableTvOrder::STATUS_SUCCESSFUL,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 3420000,
                        'ledger_balance_kobo' => 3460000,
                        'locked_balance_kobo' => 40000,
                    ],
                ],
            ]);

        $rawBody = (string) $dstvRes->getContent();
        $this->assertStringNotContainsString('cable_secret_must_strip', $rawBody);
        $this->assertStringNotContainsString('cable_token_must_strip', $rawBody);

        // 2. GOtv (2-month renewal — server multiplies 720000 * 2 + 10000 fee = 1450000)
        $gotvRes = $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '7029183412',
            'subscription_type' => 'renew',
            'duration_months' => 2,
        ], ['Idempotency-Key' => 'idem-cbl-gotv-1']);

        $gotvRes->assertStatus(201)
            ->assertJsonPath('data.order.provider_code', 'GOTV')
            ->assertJsonPath('data.order.duration_months', 2)
            ->assertJsonPath('data.order.amount_kobo', 1440000)
            ->assertJsonPath('data.order.fee_kobo', 10000)
            ->assertJsonPath('data.order.total_charged_kobo', 1450000);

        // 3. StarTimes (package-specific fee 5000 kobo -> 550000 + 5000 = 555000)
        $stRes = $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'STARTIMES',
            'package_code' => 'STARTIMES-CLASSIC',
            'smartcard_number' => '02193847561',
            'subscription_type' => 'change',
        ], ['Idempotency-Key' => 'idem-cbl-st-1']);

        $stRes->assertStatus(201)
            ->assertJsonPath('data.order.provider_code', 'STARTIMES')
            ->assertJsonPath('data.order.amount_kobo', 550000)
            ->assertJsonPath('data.order.fee_kobo', 5000)
            ->assertJsonPath('data.order.total_charged_kobo', 555000);

        // Verify final wallet balance (5000000 - 1580000 - 1450000 - 555000 = 1415000)
        $wallet = $fixtures['wallet']->fresh();
        $this->assertSame(1415000, $wallet->available_balance_kobo);
        $this->assertSame(1455000, $wallet->ledger_balance_kobo);
        $this->assertSame(40000, $wallet->locked_balance_kobo);

        // Zero leakage into VTU or Electricity endpoints/tables!
        $this->assertSame(3, CableTvOrder::count());
        $this->assertSame(3, WalletTransaction::count());
        $this->assertSame(0, VtuOrder::count());
        $this->assertSame(0, ElectricityOrder::count());
        $this->getJson('/api/v1/vtu/orders')->assertStatus(200)->assertJsonPath('data.total', 0);
        $this->getJson('/api/v1/electricity/orders')->assertStatus(200)->assertJsonPath('data.total', 0);
    }

    public function test_insufficient_balance_mismatched_package_suspended_user_and_frozen_wallet_are_rejected(): void
    {
        $this->seedCatalog();

        // Low balance (725000 < 720000 + 10000 fee = 730000)
        $low = $this->createUserWithWallet(['available_balance_kobo' => 725000]);
        Sanctum::actingAs($low['user']);

        $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '7029183412',
        ], ['Idempotency-Key' => 'idem-cbl-low'])
            ->assertStatus(422)
            ->assertJson(['reason' => 'insufficient_balance']);

        // Package-provider mismatch (GOtv package under DStv)
        $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'DSTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '1049283746',
        ], ['Idempotency-Key' => 'idem-cbl-mismatch'])
            ->assertStatus(422)
            ->assertJson(['reason' => 'package_provider_mismatch']);

        // Inactive package
        $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-DISCONTINUED',
            'smartcard_number' => '7029183412',
        ], ['Idempotency-Key' => 'idem-cbl-inactive'])
            ->assertStatus(422)
            ->assertJson(['reason' => 'package_unavailable']);

        // Suspended account
        $suspended = $this->createUserWithWallet(['user_status' => 'Suspended']);
        Sanctum::actingAs($suspended['user']);
        $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '7029183412',
        ], ['Idempotency-Key' => 'idem-cbl-susp'])
            ->assertStatus(403)
            ->assertJson(['reason' => 'user_not_eligible']);

        // Frozen wallet
        $frozen = $this->createUserWithWallet(['wallet_status' => 'frozen']);
        Sanctum::actingAs($frozen['user']);
        $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '7029183412',
        ], ['Idempotency-Key' => 'idem-cbl-froz'])
            ->assertStatus(403)
            ->assertJson(['reason' => 'wallet_not_active']);

        $this->assertCount(0, $this->mockProvider->recordedRequests);
        $this->assertSame(0, CableTvOrder::count());
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_idempotency_replay_and_conflict_rejection(): void
    {
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 5000000]);
        Sanctum::actingAs($fixtures['user']);

        // Missing Idempotency-Key -> 400
        $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '7029183412',
        ])->assertStatus(400);

        $first = $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '7029183412',
        ], ['Idempotency-Key' => 'idem-cbl-replay-1']);
        $first->assertStatus(201);

        // Identical retry replays cached 201 without calling provider or debiting again
        $second = $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '7029183412',
        ], ['Idempotency-Key' => 'idem-cbl-replay-1']);
        $second->assertStatus(201)
            ->assertHeader('Idempotency-Replayed', 'true')
            ->assertExactJson($first->json());

        // Same key with different package -> 409 Conflict
        $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'DSTV',
            'package_code' => 'DSTV-COMPACT',
            'smartcard_number' => '1049283746',
        ], ['Idempotency-Key' => 'idem-cbl-replay-1'])->assertStatus(409);

        $this->assertCount(2, $this->mockProvider->recordedRequests); // 1 verify + 1 vend
        $this->assertSame(4270000, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(1, CableTvOrder::count());
        $this->assertSame(1, WalletTransaction::count());
    }

    public function test_confirmed_failure_triggers_atomic_refund_and_prevents_duplicate_refunds(): void
    {
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet([
            'available_balance_kobo' => 2000000,
            'locked_balance_kobo' => 30000,
        ]);
        $this->mockProvider->setDefaultVendOutcome(CableTvProviderInterface::OUTCOME_FAILED);

        Sanctum::actingAs($fixtures['user']);

        $first = $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '7029183412',
        ], ['Idempotency-Key' => 'idem-cbl-fail-1']);

        $first->assertStatus(502)
            ->assertJson([
                'success' => false,
                'data' => [
                    'refunded' => true,
                    'order' => [
                        'status' => CableTvOrder::STATUS_REVERSED,
                        'refunded' => true,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 2000000,
                        'ledger_balance_kobo' => 2030000,
                        'locked_balance_kobo' => 30000,
                    ],
                ],
            ]);

        $orderRef = $first->json('data.order.reference');
        $reversalRef = $first->json('data.reversal_reference');
        $this->assertSame('REV-' . $orderRef, $reversalRef);

        $order = CableTvOrder::where('reference', $orderRef)->firstOrFail();
        $this->assertNotNull($order->debit_transaction_id);
        $this->assertNotNull($order->reversal_transaction_id);
        $this->assertSame(2, WalletTransaction::count());

        // Duplicate idempotency retry replays cached 502 without re-debiting or re-refunding
        $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '7029183412',
        ], ['Idempotency-Key' => 'idem-cbl-fail-1'])
            ->assertStatus(502)
            ->assertHeader('Idempotency-Replayed', 'true')
            ->assertExactJson($first->json());

        // Duplicate failure callback never double-refunds
        $service = $this->app->make(CableTvService::class);
        $service->applyProviderOutcome($orderRef, ['status' => 'failed', 'message' => 'Duplicate']);
        $this->assertSame(2000000, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(2, WalletTransaction::count());

        // Late success callback on already reversed order rejected with 409
        try {
            $service->applyProviderOutcome($orderRef, ['status' => 'success']);
            $this->fail('Expected 409 for success after reversal.');
        } catch (WalletSettlementException $e) {
            $this->assertSame('order_already_reversed', $e->reasonCode);
            $this->assertSame(409, $e->httpStatus);
        }
    }

    public function test_uncertain_timeout_stays_pending_without_refund_and_reconciles_cleanly(): void
    {
        $this->seedCatalog();
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 2000000]);
        $this->mockProvider->setDefaultVendOutcome('timeout');

        Sanctum::actingAs($fixtures['user']);

        $res = $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'STARTIMES',
            'package_code' => 'STARTIMES-CLASSIC',
            'smartcard_number' => '02193847561',
        ], ['Idempotency-Key' => 'idem-cbl-timeout-1']);

        $res->assertStatus(202)
            ->assertJson([
                'success' => true,
                'data' => [
                    'refunded' => false,
                    'reversal_reference' => null,
                    'order' => [
                        'status' => CableTvOrder::STATUS_PENDING,
                        'reconciliation_required' => true,
                    ],
                    'wallet' => [
                        'available_balance_kobo' => 1445000,
                    ],
                ],
            ]);

        $orderRef = $res->json('data.order.reference');
        $this->assertSame(1, WalletTransaction::count());
        $this->assertSame(0, WalletTransaction::where('source', WalletTransaction::SOURCE_ORDER_REVERSAL)->count());

        // Idempotent retry replays 202 without double-debiting
        $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'STARTIMES',
            'package_code' => 'STARTIMES-CLASSIC',
            'smartcard_number' => '02193847561',
        ], ['Idempotency-Key' => 'idem-cbl-timeout-1'])
            ->assertStatus(202)
            ->assertHeader('Idempotency-Replayed', 'true');
        $this->assertSame(1445000, $fixtures['wallet']->fresh()->available_balance_kobo);

        // Later reconciliation resolves to Successful once provider confirms
        $this->mockProvider->usingStatusHandler(fn () => [
            'status' => 'success',
            'provider_reference' => 'PRV-CBL-RECON-1',
        ]);
        $reconciled = $this->app->make(CableTvService::class)->reconcileOrder($orderRef);
        $this->assertSame(CableTvOrder::STATUS_SUCCESSFUL, $reconciled['order']->status);
        $this->assertFalse($reconciled['order']->reconciliation_required);
        $this->assertSame(1445000, $fixtures['wallet']->fresh()->available_balance_kobo);
    }

    public function test_cross_user_order_access_is_blocked(): void
    {
        $this->seedCatalog();
        $userA = $this->createUserWithWallet(['available_balance_kobo' => 2000000]);
        $userB = $this->createUserWithWallet(['available_balance_kobo' => 2000000]);

        Sanctum::actingAs($userA['user']);
        $created = $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '7029183412',
        ], ['Idempotency-Key' => 'idem-cbl-owner-a']);
        $created->assertStatus(201);
        $refA = $created->json('data.order.reference');

        $this->getJson('/api/v1/cable-tv/orders')->assertStatus(200)->assertJsonPath('data.total', 1);
        $this->getJson("/api/v1/cable-tv/orders/{$refA}")->assertStatus(200)->assertJsonPath('data.reference', $refA);

        Sanctum::actingAs($userB['user']);
        $this->getJson('/api/v1/cable-tv/orders')->assertStatus(200)->assertJsonPath('data.total', 0);
        $this->getJson("/api/v1/cable-tv/orders/{$refA}")
            ->assertStatus(403)
            ->assertJson(['success' => false, 'reason' => 'ownership_mismatch']);

        $this->getJson('/api/v1/cable-tv/orders/DMS-CBL-UNKNOWN-999')
            ->assertStatus(404)
            ->assertJson(['reason' => 'order_not_found']);
    }

    public function test_concurrent_purchase_protection_and_rate_limiting(): void
    {
        $this->seedCatalog();
        // Balance 1000000 kobo; two concurrent GOtv Max (730000 kobo each) attempts.
        $fixtures = $this->createUserWithWallet(['available_balance_kobo' => 1000000]);
        $baselineTxLevel = DB::transactionLevel();
        $secondResponse = null;
        $inFlightTriggered = false;

        $this->mockProvider->usingVendHandler(function () use ($baselineTxLevel, &$inFlightTriggered, &$secondResponse): array {
            if (DB::transactionLevel() !== $baselineTxLevel) {
                throw new LogicException('DB transaction must not remain open during external Cable TV vending.');
            }

            if (! $inFlightTriggered) {
                $inFlightTriggered = true;
                $secondResponse = $this->postJson('/api/v1/cable-tv/orders', [
                    'transaction_pin' => '1234',
                    'provider_code' => 'GOTV',
                    'package_code' => 'GOTV-MAX',
                    'smartcard_number' => '7029183412',
                ], ['Idempotency-Key' => 'idem-cbl-conc-2']);
            }

            return [
                'status' => 'success',
                'provider_reference' => 'PRV-CBL-CONC-1',
            ];
        });

        Sanctum::actingAs($fixtures['user']);

        $firstResponse = $this->postJson('/api/v1/cable-tv/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'GOTV',
            'package_code' => 'GOTV-MAX',
            'smartcard_number' => '7029183412',
        ], ['Idempotency-Key' => 'idem-cbl-conc-1']);

        $firstResponse->assertStatus(201);
        $secondResponse->assertStatus(422)->assertJson(['reason' => 'insufficient_balance']);
        $this->assertSame(270000, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(1, CableTvOrder::count());

        // Rate limiting checks
        config()->set('services.cable_tv.validate_rate_limit_per_minute', 2);
        config()->set('services.cable_tv.purchase_rate_limit_per_minute', 2);

        $rlUser = $this->createUserWithWallet(['available_balance_kobo' => 5000000]);
        $this->mockProvider->usingVendHandler(null);
        RateLimiter::clear('cable-tv-validate|' . $rlUser['user']->id);
        RateLimiter::clear('cable-tv-purchase|' . $rlUser['user']->id);
        Sanctum::actingAs($rlUser['user']);

        $this->postJson('/api/v1/cable-tv/validate', ['provider_code' => 'DSTV', 'smartcard_number' => '1049283746'])->assertStatus(200);
        $this->postJson('/api/v1/cable-tv/validate', ['provider_code' => 'DSTV', 'smartcard_number' => '1049283746'])->assertStatus(200);
        $this->postJson('/api/v1/cable-tv/validate', ['provider_code' => 'DSTV', 'smartcard_number' => '1049283746'])->assertStatus(429);

        $this->postJson('/api/v1/cable-tv/orders', ['provider_code' => 'STARTIMES', 'package_code' => 'STARTIMES-CLASSIC', 'smartcard_number' => '02193847561', 'transaction_pin' => '1234'], ['Idempotency-Key' => 'idem-cbl-rl-1'])->assertStatus(201);
        $this->postJson('/api/v1/cable-tv/orders', ['provider_code' => 'STARTIMES', 'package_code' => 'STARTIMES-CLASSIC', 'smartcard_number' => '02193847561', 'transaction_pin' => '1234'], ['Idempotency-Key' => 'idem-cbl-rl-2'])->assertStatus(201);
        $this->postJson('/api/v1/cable-tv/orders', ['provider_code' => 'STARTIMES', 'package_code' => 'STARTIMES-CLASSIC', 'smartcard_number' => '02193847561', 'transaction_pin' => '1234'], ['Idempotency-Key' => 'idem-cbl-rl-3'])->assertStatus(429);
    }
}
