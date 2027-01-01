<?php

namespace Tests\Feature;

use App\Contracts\Integrations\EducationPinProviderInterface;
use App\Exceptions\EducationPinProviderException;
use App\Exceptions\WalletSettlementException;
use App\Models\CableTvOrder;
use App\Models\EducationPinOrder;
use App\Models\EducationPinProduct;
use App\Models\EducationPinProvider;
use App\Models\ElectricityOrder;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\Education\EducationPinService;
use App\Services\Education\MockEducationPinProvider;
use App\Services\Education\NullEducationPinProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use InvalidArgumentException;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class EducationPinSalesTest extends TestCase
{
    use RefreshDatabase;

    private MockEducationPinProvider $mockProvider;

    protected function setUp(): void
    {
        parent::setUp();

        // Hard safety guard: run migrations and tests strictly on isolated SQLite :memory:.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.education_pin', [
            'driver' => 'mock',
            'base_url' => null,
            'api_key' => null,
            'secret_key' => null,
            'webhook_secret' => null,
            'timeout' => 25,
            'purchase_rate_limit_per_minute' => 10,
            'read_rate_limit_per_minute' => 60,
        ]);

        $this->mockProvider = new MockEducationPinProvider();
        $this->app->instance(EducationPinProviderInterface::class, $this->mockProvider);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(array $overrides = []): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => $overrides['full_name'] ?? 'Education Test User',
            'email' => $overrides['email'] ?? "edu-{$suffix}@danmusa.test",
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
        $waec = EducationPinProvider::create([
            'code' => EducationPinProvider::CODE_WAEC,
            'name' => 'West African Examinations Council',
            'short_name' => 'WAEC',
            'description' => 'WAEC WASSCE Result Checker PINs',
            'provider_code' => 'SECRET-VENDOR-WAEC',
            'service_fee_kobo' => 5000, // NGN 50
            'active' => true,
        ]);

        $neco = EducationPinProvider::create([
            'code' => EducationPinProvider::CODE_NECO,
            'name' => 'National Examinations Council',
            'short_name' => 'NECO',
            'description' => 'NECO Result Checking Tokens',
            'provider_code' => 'SECRET-VENDOR-NECO',
            'service_fee_kobo' => 5000, // NGN 50 default
            'active' => true,
        ]);

        $jamb = EducationPinProvider::create([
            'code' => EducationPinProvider::CODE_JAMB,
            'name' => 'Joint Admissions and Matriculation Board',
            'short_name' => 'JAMB',
            'description' => 'JAMB UTME & Direct Entry e-PINs',
            'provider_code' => 'SECRET-VENDOR-JAMB',
            'service_fee_kobo' => 10000, // NGN 100
            'active' => true,
        ]);

        $waecChecker = EducationPinProduct::create([
            'education_pin_provider_id' => $waec->id,
            'code' => 'WAEC-RESULT-CHECKER',
            'name' => 'WAEC Result Checker PIN',
            'description' => 'WASSCE result checking scratch card PIN and serial number.',
            'exam_type' => 'WASSCE',
            'exam_session' => '2026',
            'provider_product_code' => 'SECRET-PROD-WAEC-01',
            'requires_profile_code' => false,
            'min_quantity' => 1,
            'max_quantity' => 5,
            'price_kobo' => 380000, // NGN 3,800
            'fee_kobo' => null,     // falls back to provider 5000 kobo
            'active' => true,
        ]);

        $necoToken = EducationPinProduct::create([
            'education_pin_provider_id' => $neco->id,
            'code' => 'NECO-RESULT-TOKEN',
            'name' => 'NECO Result Checking Token',
            'description' => 'NECO SSCE result verification token.',
            'exam_type' => 'SSCE',
            'exam_session' => '2026',
            'provider_product_code' => 'SECRET-PROD-NECO-01',
            'requires_profile_code' => false,
            'min_quantity' => 1,
            'max_quantity' => 5,
            'price_kobo' => 120000, // NGN 1,200
            'fee_kobo' => 2500,     // product-level override: NGN 25
            'active' => true,
        ]);

        $jambEpin = EducationPinProduct::create([
            'education_pin_provider_id' => $jamb->id,
            'code' => 'JAMB-UTME-EPIN',
            'name' => 'JAMB UTME e-PIN (With Mock)',
            'description' => 'JAMB UTME registration e-PIN linked to candidate profile code.',
            'exam_type' => 'UTME',
            'exam_session' => '2026',
            'provider_product_code' => 'SECRET-PROD-JAMB-UTME',
            'requires_profile_code' => true,
            'min_quantity' => 1,
            'max_quantity' => 1,
            'price_kobo' => 620000, // NGN 6,200
            'fee_kobo' => null,     // falls back to provider 10000 kobo
            'active' => true,
        ]);

        $inactiveProduct = EducationPinProduct::create([
            'education_pin_provider_id' => $waec->id,
            'code' => 'WAEC-INACTIVE',
            'name' => 'Legacy WAEC PIN',
            'description' => 'Discontinued product',
            'exam_type' => 'WASSCE',
            'exam_session' => '2024',
            'provider_product_code' => 'SECRET-PROD-OLD',
            'requires_profile_code' => false,
            'min_quantity' => 1,
            'max_quantity' => 5,
            'price_kobo' => 300000,
            'fee_kobo' => 0,
            'active' => false,
        ]);

        return compact('waec', 'neco', 'jamb', 'waecChecker', 'necoToken', 'jambEpin', 'inactiveProduct');
    }

    public function test_null_provider_fails_closed_mock_supports_balance_and_container_binds_driver(): void
    {
        $nullProvider = new NullEducationPinProvider();

        $this->assertSame('null', $nullProvider->providerName());
        $this->assertFalse($nullProvider->supportsBalanceEnquiry());
        $this->assertNull($nullProvider->getBalance());

        try {
            $nullProvider->purchasePin('WAEC', 'WAEC-RESULT-CHECKER', 1, 'DMS-EDU-TEST-1');
            $this->fail('Expected NullEducationPinProvider::purchasePin to throw EducationPinProviderException.');
        } catch (EducationPinProviderException $e) {
            $this->assertFalse($e->isUncertain);
            $this->assertSame(503, $e->httpStatus);
            $this->assertStringContainsString('currently configured', $e->getMessage());
        }

        try {
            $nullProvider->queryTransactionStatus('DMS-EDU-TEST-1');
            $this->fail('Expected NullEducationPinProvider::queryTransactionStatus to throw EducationPinProviderException.');
        } catch (EducationPinProviderException $e) {
            $this->assertTrue($e->isUncertain);
            $this->assertSame(503, $e->httpStatus);
            $this->assertStringContainsString('currently configured', $e->getMessage());
        }

        // Mock provider balance enquiry.
        $this->assertTrue($this->mockProvider->supportsBalanceEnquiry());
        $this->assertSame(['balance_kobo' => 40000000, 'currency' => 'NGN'], $this->mockProvider->getBalance());
        $this->mockProvider->configureBalance(false);
        $this->assertFalse($this->mockProvider->supportsBalanceEnquiry());
        $this->assertNull($this->mockProvider->getBalance());

        // Container binding resolves driver from services.education_pin.driver.
        $this->app->forgetInstance(EducationPinProviderInterface::class);
        config()->set('services.education_pin.driver', 'null');
        $this->assertInstanceOf(NullEducationPinProvider::class, $this->app->make(EducationPinProviderInterface::class));

        config()->set('services.education_pin.driver', 'mock');
        $this->assertInstanceOf(MockEducationPinProvider::class, $this->app->make(EducationPinProviderInterface::class));

        config()->set('services.education_pin.driver', 'unknown_vendor');
        $this->expectException(InvalidArgumentException::class);
        $this->app->make(EducationPinProviderInterface::class);
    }

    public function test_endpoints_require_auth_and_catalog_hides_inactive_and_vendor_codes(): void
    {
        $this->seedCatalog();

        // All 5 endpoints must require Sanctum authentication.
        $this->getJson('/api/v1/education/providers')->assertStatus(401);
        $this->getJson('/api/v1/education/products')->assertStatus(401);
        $this->postJson('/api/v1/education/orders', [], ['Idempotency-Key' => 'unauth-edu-1'])->assertStatus(401);
        $this->getJson('/api/v1/education/orders')->assertStatus(401);
        $this->getJson('/api/v1/education/orders/DMS-EDU-20261213-TEST')->assertStatus(401);

        ['user' => $user] = $this->createUserWithWallet();
        Sanctum::actingAs($user);

        // Providers listing returns active WAEC, NECO, JAMB without upstream vendor secrets.
        $providersRes = $this->getJson('/api/v1/education/providers')
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonCount(3, 'data');

        $this->assertStringNotContainsString('SECRET-VENDOR-', $providersRes->getContent());
        foreach ($providersRes->json('data') as $providerRow) {
            $this->assertArrayNotHasKey('provider_code', $providerRow);
        }

        // Products listing returns 3 active products, excludes inactive, hides vendor product codes.
        $productsRes = $this->getJson('/api/v1/education/products')
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonCount(3, 'data');

        $this->assertStringNotContainsString('SECRET-PROD-', $productsRes->getContent());
        $this->assertStringNotContainsString('WAEC-INACTIVE', $productsRes->getContent());

        // Provider filter works and rejects unsupported exam bodies.
        $this->getJson('/api/v1/education/products?provider_code=JAMB')
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.code', 'JAMB-UTME-EPIN')
            ->assertJsonPath('data.0.requires_profile_code', true)
            ->assertJsonPath('data.0.price_kobo', 620000)
            ->assertJsonPath('data.0.fee_kobo', 10000)
            ->assertJsonPath('data.0.total_price_kobo', 630000);

        $this->getJson('/api/v1/education/products?provider_code=UNKNOWN')
            ->assertStatus(422)
            ->assertJsonPath('success', false);
    }

    public function test_successful_waec_neco_and_jamb_purchases_use_server_pricing_and_isolate_orders(): void
    {
        $this->seedCatalog();

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet([
            'available_balance_kobo' => 2500000, // NGN 25,000
            'locked_balance_kobo' => 150000,     // NGN 1,500 (must stay untouched)
        ]);
        Sanctum::actingAs($user);

        // 1. WAEC purchase (quantity=2) with tampered client-side pricing fields (must be ignored).
        $waecRes = $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'waec',
            'product_code' => 'WAEC-RESULT-CHECKER',
            'quantity' => 2,
            'customer_phone' => '08031234567',
            // Attempted price tampering:
            'unit_price_kobo' => 1,
            'amount_kobo' => 1,
            'fee_kobo' => 0,
            'total_charged_kobo' => 1,
        ], ['Idempotency-Key' => 'edu-waec-001']);

        $waecRes->assertStatus(201)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.refunded', false)
            ->assertJsonPath('data.order.provider_code', 'WAEC')
            ->assertJsonPath('data.order.product_code', 'WAEC-RESULT-CHECKER')
            ->assertJsonPath('data.order.quantity', 2)
            ->assertJsonPath('data.order.unit_price_kobo', 380000)
            ->assertJsonPath('data.order.amount_kobo', 760000)
            ->assertJsonPath('data.order.fee_kobo', 5000)
            ->assertJsonPath('data.order.total_charged_kobo', 765000)
            ->assertJsonPath('data.order.status', EducationPinOrder::STATUS_SUCCESSFUL)
            ->assertJsonPath('data.order.pin_count', 2)
            ->assertJsonMissingPath('data.order.pins')
            ->assertJsonPath('data.wallet.available_balance_kobo', 1735000)
            ->assertJsonPath('data.wallet.ledger_balance_kobo', 1885000)
            ->assertJsonPath('data.wallet.locked_balance_kobo', 150000);

        $waecDetail = $this->getJson('/api/v1/education/orders/' . $waecRes->json('data.order.reference'))
            ->assertOk()
            ->assertJsonCount(2, 'data.pins');
        $this->assertNotEmpty($waecDetail->json('data.pins.0.pin'));
        $this->assertNotEmpty($waecDetail->json('data.pins.0.serial_number'));
        $this->assertNotEmpty($waecDetail->json('data.pins.1.pin'));

        // 2. NECO purchase using product-level fee override (2500 kobo instead of provider 5000).
        $necoRes = $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'NECO',
            'product_code' => 'NECO-RESULT-TOKEN',
            'quantity' => 1,
        ], ['Idempotency-Key' => 'edu-neco-001']);

        $necoRes->assertStatus(201)
            ->assertJsonPath('data.order.provider_code', 'NECO')
            ->assertJsonPath('data.order.unit_price_kobo', 120000)
            ->assertJsonPath('data.order.amount_kobo', 120000)
            ->assertJsonPath('data.order.fee_kobo', 2500)
            ->assertJsonPath('data.order.total_charged_kobo', 122500)
            ->assertJsonPath('data.order.status', EducationPinOrder::STATUS_SUCCESSFUL)
            ->assertJsonPath('data.order.pin_count', 1)
            ->assertJsonMissingPath('data.order.pins')
            ->assertJsonPath('data.wallet.available_balance_kobo', 1612500);

        // 3. JAMB requires profile_code and enforces max_quantity=1.
        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'JAMB',
            'product_code' => 'JAMB-UTME-EPIN',
            'quantity' => 1,
        ], ['Idempotency-Key' => 'edu-jamb-no-profile'])
            ->assertStatus(422)
            ->assertJsonPath('reason', 'profile_code_required');

        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'JAMB',
            'product_code' => 'JAMB-UTME-EPIN',
            'quantity' => 2,
            'profile_code' => '5498123456',
        ], ['Idempotency-Key' => 'edu-jamb-bad-qty'])
            ->assertStatus(422)
            ->assertJsonPath('reason', 'invalid_quantity');

        // Valid JAMB e-PIN purchase.
        $jambRes = $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'JAMB',
            'product_code' => 'JAMB-UTME-EPIN',
            'quantity' => 1,
            'profile_code' => '5498123456',
            'customer_phone' => '+2348098765432',
        ], ['Idempotency-Key' => 'edu-jamb-001']);

        $jambRes->assertStatus(201)
            ->assertJsonPath('data.order.provider_code', 'JAMB')
            ->assertJsonPath('data.order.profile_code', '5498123456')
            ->assertJsonPath('data.order.customer_phone', '08098765432')
            ->assertJsonPath('data.order.total_charged_kobo', 630000)
            ->assertJsonPath('data.order.status', EducationPinOrder::STATUS_SUCCESSFUL)
            ->assertJsonPath('data.order.pin_count', 1)
            ->assertJsonMissingPath('data.order.pins')
            ->assertJsonPath('data.wallet.available_balance_kobo', 982500)
            ->assertJsonPath('data.wallet.locked_balance_kobo', 150000);

        // Verify immutable ledger entries and strict isolation from VTU / Electricity / Cable TV tables.
        $this->assertSame(3, EducationPinOrder::count());
        $this->assertSame(3, WalletTransaction::count());
        $this->assertSame(0, VtuOrder::count());
        $this->assertSame(0, ElectricityOrder::count());
        $this->assertSame(0, CableTvOrder::count());

        $this->getJson('/api/v1/vtu/orders')->assertOk()->assertJsonPath('data.total', 0);
        $this->getJson('/api/v1/electricity/orders')->assertOk()->assertJsonPath('data.total', 0);
        $this->getJson('/api/v1/cable-tv/orders')->assertOk()->assertJsonPath('data.total', 0);

        // Verify wallet_transactions have related_order_id=null and source=vtu_bill_purchase.
        foreach (WalletTransaction::all() as $tx) {
            $this->assertNull($tx->related_order_id);
            $this->assertSame(WalletTransaction::SOURCE_VTU_BILL, $tx->source);
            $this->assertSame(WalletTransaction::DIRECTION_DEBIT, $tx->direction);
        }
    }

    public function test_pin_privacy_encryption_at_rest_hidden_serialization_logs_and_endpoint_redaction(): void
    {
        $this->seedCatalog();

        ['user' => $user] = $this->createUserWithWallet(['available_balance_kobo' => 2000000]);
        Sanctum::actingAs($user);

        $secretPin = '9988-7766-5544';
        $secretSerial = 'WAECSN1122334455';
        $secretVendorKey = 'sk_live_vendor_secret_987654321';

        $loggedPayload = [];
        Log::listen(function (MessageLogged $event) use (&$loggedPayload): void {
            $loggedPayload[] = $event->message . ' ' . json_encode($event->context);
        });

        $this->mockProvider->usingPurchaseHandler(fn (array $req): array => [
            'status' => 'success',
            'provider_reference' => 'VEND-PRIV-001',
            'pins' => [
                ['pin' => $secretPin, 'serial_number' => $secretSerial],
            ],
            // Deliberately inject sensitive upstream fields that must be stripped.
            'api_key' => $secretVendorKey,
            'secret_key' => 'super-secret-value',
            'authorization' => 'Bearer top-secret-token',
            'pin' => $secretPin,
            'message' => 'Generated successfully.',
        ]);

        $purchaseRes = $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'WAEC',
            'product_code' => 'WAEC-RESULT-CHECKER',
            'quantity' => 1,
        ], ['Idempotency-Key' => 'edu-privacy-001']);

        $purchaseRes->assertStatus(201)
            ->assertJsonPath('data.order.pin_count', 1)
            ->assertJsonMissingPath('data.order.pins');

        $this->assertStringNotContainsString($secretPin, $purchaseRes->getContent());
        $this->assertStringNotContainsString($secretSerial, $purchaseRes->getContent());
        $this->assertStringNotContainsString($secretVendorKey, $purchaseRes->getContent());

        $reference = (string) $purchaseRes->json('data.order.reference');

        // 1. Raw database column must store encrypted ciphertext, NEVER plaintext PIN/serial.
        $rawRow = DB::table('education_pin_orders')->where('reference', $reference)->first();
        $this->assertNotNull($rawRow->delivered_pins);
        $this->assertStringNotContainsString($secretPin, (string) $rawRow->delivered_pins);
        $this->assertStringNotContainsString($secretSerial, (string) $rawRow->delivered_pins);

        // 2. Metadata JSON must NEVER contain PINs or vendor credentials.
        $rawMeta = (string) ($rawRow->metadata ?? '');
        $this->assertStringNotContainsString($secretPin, $rawMeta);
        $this->assertStringNotContainsString($secretSerial, $rawMeta);
        $this->assertStringNotContainsString($secretVendorKey, $rawMeta);
        $this->assertStringNotContainsString('super-secret-value', $rawMeta);
        $this->assertStringNotContainsString('top-secret-token', $rawMeta);

        // 3. Eloquent model default serialization omits delivered_pins ($hidden).
        $orderModel = EducationPinOrder::query()->where('reference', $reference)->firstOrFail();
        $this->assertArrayNotHasKey('delivered_pins', $orderModel->toArray());
        $this->assertStringNotContainsString($secretPin, $orderModel->toJson());

        // 4. Bulk orders listing endpoint MUST omit raw PINs (only pin_count is returned).
        $listRes = $this->getJson('/api/v1/education/orders')
            ->assertOk()
            ->assertJsonPath('data.total', 1)
            ->assertJsonPath('data.data.0.pin_count', 1)
            ->assertJsonMissingPath('data.data.0.pins');
        $this->assertStringNotContainsString($secretPin, $listRes->getContent());
        $this->assertStringNotContainsString($secretSerial, $listRes->getContent());

        // 5. Authenticated purchaser CAN retrieve PINs via order detail when Successful.
        $this->getJson("/api/v1/education/orders/{$reference}")
            ->assertOk()
            ->assertJsonPath('data.status', EducationPinOrder::STATUS_SUCCESSFUL)
            ->assertJsonPath('data.pins.0.pin', $secretPin)
            ->assertJsonPath('data.pins.0.serial_number', $secretSerial);

        // 6. Wallet transactions endpoint MUST NEVER contain PINs.
        $walletTxRes = $this->getJson('/api/v1/wallet/transactions')->assertOk();
        $this->assertStringNotContainsString($secretPin, $walletTxRes->getContent());
        $this->assertStringNotContainsString($secretSerial, $walletTxRes->getContent());

        // 7. Logs MUST NEVER contain PINs or vendor credentials.
        $allLogs = implode("\n", $loggedPayload);
        $this->assertStringNotContainsString($secretPin, $allLogs);
        $this->assertStringNotContainsString($secretSerial, $allLogs);
        $this->assertStringNotContainsString($secretVendorKey, $allLogs);
    }

    public function test_incomplete_pin_delivery_downgrades_to_pending_without_exposing_pins_or_refunding(): void
    {
        $this->seedCatalog();

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(['available_balance_kobo' => 2000000]);
        Sanctum::actingAs($user);

        // Upstream claims "success" for quantity=2, but returns only 1 PIN!
        $this->mockProvider->usingPurchaseHandler(fn (): array => [
            'status' => 'success',
            'provider_reference' => 'VEND-PARTIAL-001',
            'pins' => [
                ['pin' => '1111-2222-3333', 'serial_number' => 'WAECSN000001'],
            ],
            'message' => 'Success',
        ]);

        $res = $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'WAEC',
            'product_code' => 'WAEC-RESULT-CHECKER',
            'quantity' => 2,
        ], ['Idempotency-Key' => 'edu-incomplete-001']);

        $res->assertStatus(202)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.refunded', false)
            ->assertJsonPath('data.order.status', EducationPinOrder::STATUS_PENDING)
            ->assertJsonPath('data.order.reconciliation_required', true)
            ->assertJsonPath('data.order.pin_count', 0)
            ->assertJsonMissingPath('data.order.pins');

        $this->assertStringNotContainsString('1111-2222-3333', $res->getContent());

        // Wallet remains debited (no automatic refund on uncertain/incomplete delivery).
        $wallet->refresh();
        $this->assertSame(1235000, $wallet->available_balance_kobo);
        $this->assertSame(1, WalletTransaction::count());

        $reference = (string) $res->json('data.order.reference');
        $rawRow = DB::table('education_pin_orders')->where('reference', $reference)->first();
        $this->assertNull($rawRow->delivered_pins);

        $detailRes = $this->getJson("/api/v1/education/orders/{$reference}")
            ->assertOk()
            ->assertJsonPath('data.status', EducationPinOrder::STATUS_PENDING)
            ->assertJsonPath('data.pin_count', 0)
            ->assertJsonMissingPath('data.pins');
        $this->assertStringNotContainsString('1111-2222-3333', $detailRes->getContent());
    }

    public function test_insufficient_balance_suspended_user_frozen_wallet_and_invalid_product_rejected(): void
    {
        $this->seedCatalog();

        // 1. Insufficient balance
        ['user' => $lowUser, 'wallet' => $lowWallet] = $this->createUserWithWallet(['available_balance_kobo' => 100000]);
        Sanctum::actingAs($lowUser);

        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'WAEC',
            'product_code' => 'WAEC-RESULT-CHECKER',
            'quantity' => 1,
        ], ['Idempotency-Key' => 'edu-low-bal'])
            ->assertStatus(422)
            ->assertJsonPath('reason', 'insufficient_balance');

        $this->assertSame(100000, $lowWallet->fresh()->available_balance_kobo);
        $this->assertCount(0, $this->mockProvider->recordedRequests);

        // 2. Suspended user
        ['user' => $suspendedUser] = $this->createUserWithWallet([
            'available_balance_kobo' => 2000000,
            'user_status' => 'Suspended',
        ]);
        Sanctum::actingAs($suspendedUser);

        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'WAEC',
            'product_code' => 'WAEC-RESULT-CHECKER',
        ], ['Idempotency-Key' => 'edu-suspended'])
            ->assertStatus(403)
            ->assertJsonPath('reason', 'user_not_eligible');

        // 3. Frozen wallet
        ['user' => $frozenUser] = $this->createUserWithWallet([
            'available_balance_kobo' => 2000000,
            'wallet_status' => 'frozen',
        ]);
        Sanctum::actingAs($frozenUser);

        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'NECO',
            'product_code' => 'NECO-RESULT-TOKEN',
        ], ['Idempotency-Key' => 'edu-frozen'])
            ->assertStatus(403)
            ->assertJsonPath('reason', 'wallet_not_active');

        // 4. Product-provider mismatch & inactive product
        ['user' => $activeUser] = $this->createUserWithWallet(['available_balance_kobo' => 2000000]);
        Sanctum::actingAs($activeUser);

        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'WAEC',
            'product_code' => 'NECO-RESULT-TOKEN',
        ], ['Idempotency-Key' => 'edu-mismatch'])
            ->assertStatus(422)
            ->assertJsonPath('reason', 'product_provider_mismatch');

        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'WAEC',
            'product_code' => 'WAEC-INACTIVE',
        ], ['Idempotency-Key' => 'edu-inactive'])
            ->assertStatus(422)
            ->assertJsonPath('reason', 'product_unavailable');

        $this->assertCount(0, $this->mockProvider->recordedRequests);
        $this->assertSame(0, EducationPinOrder::count());
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_idempotency_enforces_header_replays_identical_requests_and_rejects_conflicts(): void
    {
        $this->seedCatalog();

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(['available_balance_kobo' => 2000000]);
        Sanctum::actingAs($user);

        // Missing Idempotency-Key rejected.
        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'NECO',
            'product_code' => 'NECO-RESULT-TOKEN',
        ])->assertStatus(400);

        $payload = [
            'provider_code' => 'NECO',
            'product_code' => 'NECO-RESULT-TOKEN',
            'quantity' => 1,
            'transaction_pin' => '1234',
        ];

        $first = $this->postJson('/api/v1/education/orders', $payload, ['Idempotency-Key' => 'edu-idem-100'])
            ->assertStatus(201);

        // Identical retry replays exact response without charging again or calling upstream again.
        $replay = $this->postJson('/api/v1/education/orders', $payload, ['Idempotency-Key' => 'edu-idem-100'])
            ->assertStatus(201)
            ->assertHeader('Idempotency-Replayed', 'true');

        $this->assertSame($first->json('data.order.reference'), $replay->json('data.order.reference'));
        $this->assertSame($first->json('data.order.pin_count'), $replay->json('data.order.pin_count'));
        $replay->assertJsonMissingPath('data.order.pins');
        $this->assertCount(1, $this->mockProvider->recordedRequests);
        $this->assertSame(1, EducationPinOrder::count());
        $this->assertSame(1, WalletTransaction::count());
        $this->assertSame(1877500, $wallet->fresh()->available_balance_kobo);

        // Conflicting payload with same key rejected with 409.
        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'NECO',
            'product_code' => 'NECO-RESULT-TOKEN',
            'quantity' => 2,
        ], ['Idempotency-Key' => 'edu-idem-100'])->assertStatus(409);

        $this->assertCount(1, $this->mockProvider->recordedRequests);
        $this->assertSame(1, EducationPinOrder::count());
    }

    public function test_confirmed_failure_refunds_atomically_and_blocks_duplicate_refunds_and_invalid_transitions(): void
    {
        $this->seedCatalog();

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(['available_balance_kobo' => 2000000]);
        Sanctum::actingAs($user);

        $this->mockProvider->setDefaultOutcome(EducationPinProviderInterface::OUTCOME_FAILED);

        $payload = [
            'provider_code' => 'WAEC',
            'product_code' => 'WAEC-RESULT-CHECKER',
            'quantity' => 1,
            'transaction_pin' => '1234',
        ];

        $failRes = $this->postJson('/api/v1/education/orders', $payload, ['Idempotency-Key' => 'edu-fail-001']);

        $failRes->assertStatus(502)
            ->assertJsonPath('success', false)
            ->assertJsonPath('data.refunded', true)
            ->assertJsonPath('data.order.status', EducationPinOrder::STATUS_REVERSED)
            ->assertJsonPath('data.order.pin_count', 0)
            ->assertJsonMissingPath('data.order.pins')
            ->assertJsonPath('data.wallet.available_balance_kobo', 2000000)
            ->assertJsonPath('data.wallet.ledger_balance_kobo', 2000000);

        $orderRef = (string) $failRes->json('data.order.reference');
        $revRef = (string) $failRes->json('data.reversal_reference');
        $this->assertStringStartsWith('REV-DMS-EDU-', $revRef);

        // Exact replay of failed idempotency key returns persisted 502 without re-debiting or re-refunding.
        $replay = $this->postJson('/api/v1/education/orders', $payload, ['Idempotency-Key' => 'edu-fail-001'])
            ->assertStatus(502)
            ->assertHeader('Idempotency-Replayed', 'true');
        $this->assertSame($orderRef, $replay->json('data.order.reference'));
        $this->assertCount(1, $this->mockProvider->recordedRequests);
        $this->assertSame(2, WalletTransaction::count()); // 1 debit + 1 reversal

        // Duplicate failure callback/reconciliation must NEVER issue a second refund.
        /** @var EducationPinService $service */
        $service = $this->app->make(EducationPinService::class);
        $dupOutcome = $service->applyProviderOutcome($orderRef, [
            'status' => 'failed',
            'provider_reference' => 'DUP-FAIL',
            'message' => 'Duplicate failure callback',
        ]);
        $this->assertTrue($dupOutcome['refunded']);
        $this->assertSame($revRef, $dupOutcome['reversal_reference']);
        $this->assertSame(2, WalletTransaction::count());
        $this->assertSame(2000000, $wallet->fresh()->available_balance_kobo);

        // Late success callback on already-reversed order must be rejected (409).
        try {
            $service->applyProviderOutcome($orderRef, [
                'status' => 'success',
                'provider_reference' => 'LATE-SUCCESS',
                'pins' => [['pin' => '1234-5678-9012', 'serial_number' => 'WAECSN999999']],
            ]);
            $this->fail('Expected WalletSettlementException for late success on reversed order.');
        } catch (WalletSettlementException $e) {
            $this->assertSame(409, $e->httpStatus);
            $this->assertSame('order_already_reversed', $e->reasonCode);
        }

        // Order detail for reversed order must not expose PINs.
        $this->getJson("/api/v1/education/orders/{$orderRef}")
            ->assertOk()
            ->assertJsonPath('data.status', EducationPinOrder::STATUS_REVERSED)
            ->assertJsonPath('data.pin_count', 0)
            ->assertJsonMissingPath('data.pins');

        // Late failure callback on an already-Successful order must be rejected (409) without refunding.
        $this->mockProvider->setDefaultOutcome(EducationPinProviderInterface::OUTCOME_SUCCESS);
        $okRes = $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'NECO',
            'product_code' => 'NECO-RESULT-TOKEN',
        ], ['Idempotency-Key' => 'edu-ok-then-fail'])->assertStatus(201);

        $okRef = (string) $okRes->json('data.order.reference');
        try {
            $service->applyProviderOutcome($okRef, [
                'status' => 'failed',
                'message' => 'Spurious late failure',
            ]);
            $this->fail('Expected WalletSettlementException for late failure on successful order.');
        } catch (WalletSettlementException $e) {
            $this->assertSame(409, $e->httpStatus);
            $this->assertSame('order_already_successful', $e->reasonCode);
        }

        $this->assertSame(EducationPinOrder::STATUS_SUCCESSFUL, EducationPinOrder::where('reference', $okRef)->value('status'));
        $this->assertSame(1877500, $wallet->fresh()->available_balance_kobo);
    }

    public function test_uncertain_timeout_stays_pending_without_auto_refund_and_reconciles_to_success_or_refund(): void
    {
        $this->seedCatalog();

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(['available_balance_kobo' => 2000000]);
        Sanctum::actingAs($user);

        $this->mockProvider->setDefaultOutcome('timeout');

        $payload = [
            'provider_code' => 'NECO',
            'product_code' => 'NECO-RESULT-TOKEN',
            'quantity' => 1,
            'transaction_pin' => '1234',
        ];

        $pendingRes = $this->postJson('/api/v1/education/orders', $payload, ['Idempotency-Key' => 'edu-timeout-001']);

        $pendingRes->assertStatus(202)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.refunded', false)
            ->assertJsonPath('data.reversal_reference', null)
            ->assertJsonPath('data.order.status', EducationPinOrder::STATUS_PENDING)
            ->assertJsonPath('data.order.reconciliation_required', true)
            ->assertJsonPath('data.order.pin_count', 0)
            ->assertJsonMissingPath('data.order.pins')
            ->assertJsonPath('data.wallet.available_balance_kobo', 1877500);

        $pendingRef = (string) $pendingRes->json('data.order.reference');

        // Replaying idempotency key returns cached 202 without duplicate debit or upstream call.
        $this->postJson('/api/v1/education/orders', $payload, ['Idempotency-Key' => 'edu-timeout-001'])
            ->assertStatus(202)
            ->assertHeader('Idempotency-Replayed', 'true');
        $this->assertCount(1, $this->mockProvider->recordedRequests);
        $this->assertSame(1, WalletTransaction::count());

        // Order detail while Pending exposes zero PINs.
        $this->getJson("/api/v1/education/orders/{$pendingRef}")
            ->assertOk()
            ->assertJsonPath('data.status', EducationPinOrder::STATUS_PENDING)
            ->assertJsonPath('data.pin_count', 0)
            ->assertJsonMissingPath('data.pins');

        // Reconcile pending order -> upstream confirms success with PIN!
        $reconciledPin = '4455-6677-8899';
        $reconciledSerial = 'NECOSN9988776655';
        $this->mockProvider->usingStatusHandler(fn (string $ref): array => [
            'status' => 'completed',
            'provider_reference' => 'RECON-NECO-001',
            'pins' => [
                ['pin' => $reconciledPin, 'serial_number' => $reconciledSerial],
            ],
            'message' => 'Confirmed fulfilled.',
        ]);

        /** @var EducationPinService $service */
        $service = $this->app->make(EducationPinService::class);
        $reconResult = $service->reconcileOrder($pendingRef);
        $this->assertSame(EducationPinProviderInterface::OUTCOME_SUCCESS, $reconResult['outcome']);
        $this->assertSame(EducationPinOrder::STATUS_SUCCESSFUL, $reconResult['order']->status);
        $this->assertFalse($reconResult['order']->reconciliation_required);
        $this->assertSame(1, $reconResult['order']->pin_count);

        // Calling reconcileOrder again on finalized order is an idempotent no-op (no extra upstream call).
        $requestsBefore = count($this->mockProvider->recordedRequests);
        $reconAgain = $service->reconcileOrder($pendingRef);
        $this->assertSame(EducationPinProviderInterface::OUTCOME_SUCCESS, $reconAgain['outcome']);
        $this->assertCount($requestsBefore, $this->mockProvider->recordedRequests);

        // Purchaser can now retrieve the reconciled PIN via showOrder.
        $this->getJson("/api/v1/education/orders/{$pendingRef}")
            ->assertOk()
            ->assertJsonPath('data.status', EducationPinOrder::STATUS_SUCCESSFUL)
            ->assertJsonPath('data.reconciliation_required', false)
            ->assertJsonPath('data.pins.0.pin', $reconciledPin)
            ->assertJsonPath('data.pins.0.serial_number', $reconciledSerial);

        // Now test a second timeout order that reconciles to confirmed failure -> atomic refund.
        $pendingFailRes = $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'WAEC',
            'product_code' => 'WAEC-RESULT-CHECKER',
        ], ['Idempotency-Key' => 'edu-timeout-002'])->assertStatus(202);

        $pendingFailRef = (string) $pendingFailRes->json('data.order.reference');
        $this->assertSame(1492500, $wallet->fresh()->available_balance_kobo);

        $this->mockProvider->usingStatusHandler(fn (string $ref): array => [
            'status' => 'failed',
            'provider_reference' => 'RECON-WAEC-FAIL',
            'message' => 'Confirmed failed at exam body.',
        ]);

        $reconFail = $service->reconcileOrder($pendingFailRef);
        $this->assertSame(EducationPinProviderInterface::OUTCOME_FAILED, $reconFail['outcome']);
        $this->assertTrue($reconFail['refunded']);
        $this->assertStringStartsWith('REV-DMS-EDU-', (string) $reconFail['reversal_reference']);
        $this->assertSame(EducationPinOrder::STATUS_REVERSED, $reconFail['order']->status);
        $this->assertSame(1877500, $wallet->fresh()->available_balance_kobo);
    }

    public function test_cross_user_access_is_blocked_without_pin_leakage_and_unknown_refs_handled(): void
    {
        $this->seedCatalog();

        ['user' => $owner] = $this->createUserWithWallet(['available_balance_kobo' => 2000000]);
        ['user' => $intruder] = $this->createUserWithWallet(['available_balance_kobo' => 2000000]);

        $ownerPin = '7777-8888-9999';
        $this->mockProvider->usingPurchaseHandler(fn (): array => [
            'status' => 'success',
            'provider_reference' => 'OWNER-PIN-001',
            'pins' => [['pin' => $ownerPin, 'serial_number' => 'WAECSN777888999']],
            'message' => 'OK',
        ]);

        Sanctum::actingAs($owner);
        $created = $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'WAEC',
            'product_code' => 'WAEC-RESULT-CHECKER',
        ], ['Idempotency-Key' => 'edu-owner-001'])->assertStatus(201);

        $reference = (string) $created->json('data.order.reference');

        // Intruder attempts to view owner's order detail -> 403 and zero PIN leakage.
        Sanctum::actingAs($intruder);
        $forbiddenRes = $this->getJson("/api/v1/education/orders/{$reference}")
            ->assertStatus(403)
            ->assertJsonPath('reason', 'ownership_mismatch');
        $this->assertStringNotContainsString($ownerPin, $forbiddenRes->getContent());
        $this->assertStringNotContainsString('WAECSN777888999', $forbiddenRes->getContent());

        // Intruder's order list is strictly scoped to intruder's user_id.
        $intruderList = $this->getJson('/api/v1/education/orders')
            ->assertOk()
            ->assertJsonPath('data.total', 0);
        $this->assertStringNotContainsString($reference, $intruderList->getContent());
        $this->assertStringNotContainsString($ownerPin, $intruderList->getContent());

        // Unknown reference returns 404; malformed reference returns 422.
        $this->getJson('/api/v1/education/orders/DMS-EDU-DOES-NOT-EXIST')
            ->assertStatus(404)
            ->assertJsonPath('reason', 'order_not_found');

        $this->getJson('/api/v1/education/orders/invalid%20ref')
            ->assertStatus(422)
            ->assertJsonPath('reason', 'invalid_reference');
    }

    public function test_concurrent_purchase_protection_external_call_outside_tx_and_rate_limiting(): void
    {
        $this->seedCatalog();

        // Exact balance for exactly ONE WAEC PIN (380,000 + 5,000 = 385,000 kobo).
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(['available_balance_kobo' => 385000]);
        Sanctum::actingAs($user);

        $baselineTxLevel = DB::transactionLevel();
        $txLevelDuringProviderCall = null;
        $concurrentRejected = false;

        /** @var EducationPinService $service */
        $service = $this->app->make(EducationPinService::class);

        $this->mockProvider->usingPurchaseHandler(function (array $req) use (
            &$txLevelDuringProviderCall,
            &$concurrentRejected,
            $service,
            $user,
        ): array {
            $txLevelDuringProviderCall = DB::transactionLevel();

            // Simulate a concurrent purchase racing while the first external provider call is in-flight.
            try {
                $service->purchase(
                    user: $user,
                    providerCode: 'WAEC',
                    productCode: 'WAEC-RESULT-CHECKER',
                    productId: null,
                    quantity: 1,
                    profileCode: null,
                    customerPhone: null,
                    idempotencyKey: 'edu-concurrent-race-2',
                );
            } catch (WalletSettlementException $e) {
                $concurrentRejected = ($e->httpStatus === 422 && $e->reasonCode === 'insufficient_balance');
            }

            return [
                'status' => 'success',
                'provider_reference' => 'CONC-WAEC-001',
                'pins' => [['pin' => '3333-4444-5555', 'serial_number' => 'WAECSN333444555']],
                'message' => 'Fulfilled.',
            ];
        });

        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'WAEC',
            'product_code' => 'WAEC-RESULT-CHECKER',
        ], ['Idempotency-Key' => 'edu-concurrent-race-1'])->assertStatus(201);

        // External provider call executed strictly outside DB transaction, and racing request was rejected.
        $this->assertSame($baselineTxLevel, $txLevelDuringProviderCall);
        $this->assertTrue($concurrentRejected);
        $this->assertSame(0, $wallet->fresh()->available_balance_kobo);
        $this->assertSame(1, EducationPinOrder::count());
        $this->assertSame(1, WalletTransaction::count());

        // Rate limiting enforcement on POST /api/v1/education/orders.
        ['user' => $rateUser] = $this->createUserWithWallet(['available_balance_kobo' => 5000000]);
        Sanctum::actingAs($rateUser);

        config()->set('services.education_pin.purchase_rate_limit_per_minute', 2);
        RateLimiter::clear('education-purchase:' . $rateUser->getAuthIdentifier());
        $this->mockProvider->usingPurchaseHandler(null);

        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'NECO',
            'product_code' => 'NECO-RESULT-TOKEN',
        ], ['Idempotency-Key' => 'edu-rl-1'])->assertStatus(201);

        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'NECO',
            'product_code' => 'NECO-RESULT-TOKEN',
        ], ['Idempotency-Key' => 'edu-rl-2'])->assertStatus(201);

        $this->postJson('/api/v1/education/orders', [
            'transaction_pin' => '1234',
            'provider_code' => 'NECO',
            'product_code' => 'NECO-RESULT-TOKEN',
        ], ['Idempotency-Key' => 'edu-rl-3'])->assertStatus(429);
    }
}
