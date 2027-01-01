<?php

namespace Tests\Feature;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\WalletSettlementException;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use App\Services\Vtu\MockVtuProvider;
use App\Services\Vtu\NullVtuProvider;
use App\Services\Vtu\VtuNgProvider;
use App\Services\Vtu\VtuPurchaseService;
use Database\Seeders\VtuNgSandboxDataPlansSeeder;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use RuntimeException;
use Tests\TestCase;

class VtuNgSandboxCatalogTest extends TestCase
{
    use RefreshDatabase {
        refreshDatabase as private traitRefreshDatabase;
    }

    protected function refreshDatabase(): void
    {
        // Hard safety guard BEFORE RefreshDatabase runs: never touch live MySQL danmusa_data_sub.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        $this->traitRefreshDatabase();
    }

    protected function setUp(): void
    {
        parent::setUp();

        // Hard safety guard: never touch live danmusa_data_sub.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.vtu.driver', 'null');
        config()->set('services.vtu_ng', [
            'environment' => 'sandbox',
            'base_url' => 'https://sandbox.vtu.ng/v1',
            'api_key' => 'vtu_sk_test_0123456789abcdef',
            'webhook_secret' => 'whsec_test_secret_123456',
            'timeout' => 25,
            'webhook_rate_limit_per_minute' => 120,
        ]);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(int $balanceKobo = 500000): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => 'Catalog Test User',
            'email' => "catalog-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'TestPass123!',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => $balanceKobo,
            'ledger_balance_kobo' => $balanceKobo,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        return compact('user', 'wallet');
    }

    private function createLegacyDataPlan(string $code = 'LEGACY-MTN-1GB'): VtuProduct
    {
        return VtuProduct::create([
            'code' => $code,
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => null,
            'environment' => null,
            'provider_code' => 'legacy_mtn_1gb',
            'name' => 'Legacy MTN 1GB',
            'category' => 'SME',
            'allowance_label' => '1GB',
            'validity_days' => 30,
            'provider_cost_kobo' => null,
            'customer_price_kobo' => 45000,
            'fee_kobo' => 0,
            'active' => true,
        ]);
    }

    private function createProductionDataPlan(string $code = 'VTUNG-LIVE-MTN-1GB'): VtuProduct
    {
        return VtuProduct::create([
            'code' => $code,
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_VTU_NG,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'provider_code' => 'live_mtn_1gb',
            'name' => 'MTN 1GB Live (30 Days)',
            'category' => 'Monthly',
            'allowance_label' => '1GB',
            'validity_days' => 30,
            'provider_cost_kobo' => 50000,
            'customer_price_kobo' => 55000,
            'fee_kobo' => 0,
            'active' => true,
        ]);
    }

    public function test_sandbox_seeder_is_duplicate_safe_and_enforces_unique_provider_variation_codes(): void
    {
        $seeder = new VtuNgSandboxDataPlansSeeder();
        $seeder->run();

        $this->assertSame(11, VtuProduct::query()->count());

        $initialIdsByCode = VtuProduct::query()
            ->orderBy('code')
            ->pluck('id', 'code')
            ->all();

        // Run a second time: count and UUIDs must remain identical.
        $seeder->run();

        $this->assertSame(11, VtuProduct::query()->count());
        $this->assertSame(
            $initialIdsByCode,
            VtuProduct::query()->orderBy('code')->pluck('id', 'code')->all(),
        );

        foreach (VtuNgSandboxDataPlansSeeder::verifiedSandboxPlans() as $expected) {
            $product = VtuProduct::query()->where('code', $expected['code'])->first();
            $this->assertNotNull($product);
            $this->assertStringStartsWith('VTUNG-SBX-', $product->code);
            $this->assertSame(VtuProduct::SERVICE_DATA, $product->service);
            $this->assertSame(VtuProduct::PROVIDER_VTU_NG, $product->provider);
            $this->assertSame(VtuProduct::ENV_SANDBOX, $product->environment);
            $this->assertSame($expected['network'], $product->network);
            $this->assertSame($expected['provider_code'], $product->provider_code);
            $this->assertSame($expected['name'], $product->name);
            $this->assertSame($expected['validity_days'], $product->validity_days);
            $this->assertSame($expected['provider_cost_kobo'], $product->provider_cost_kobo);
            $this->assertSame($expected['provider_cost_kobo'], $product->customer_price_kobo);
        }

        // Selling price remains independent from provider_cost_kobo.
        $mtn100 = VtuProduct::query()->where('code', 'VTUNG-SBX-MTN-100MB')->firstOrFail();
        $mtn100->update(['customer_price_kobo' => 12000]);
        $mtn100->refresh();
        $this->assertSame(10000, $mtn100->provider_cost_kobo);
        $this->assertSame(12000, $mtn100->customer_price_kobo);

        // Unique constraint blocks duplicate (provider, environment, provider_code).
        $this->expectException(QueryException::class);
        VtuProduct::create([
            'code' => 'VTUNG-SBX-MTN-100MB-DUP',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_VTU_NG,
            'environment' => VtuProduct::ENV_SANDBOX,
            'provider_code' => 'sbx_mtn_100mb',
            'name' => 'Duplicate MTN 100MB',
            'customer_price_kobo' => 10000,
            'provider_cost_kobo' => 10000,
            'active' => true,
        ]);
    }

    public function test_sandbox_seeder_refuses_non_sandbox_and_production_execution(): void
    {
        $seeder = new VtuNgSandboxDataPlansSeeder();

        config()->set('services.vtu_ng.environment', 'production');
        try {
            $seeder->run();
            $this->fail('Expected RuntimeException when vtu_ng.environment is production.');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('sandbox', $e->getMessage());
        }
        $this->assertSame(0, VtuProduct::query()->count());

        // Even if vtu_ng.environment is sandbox, APP_ENV=production must refuse execution.
        config()->set('services.vtu_ng.environment', 'sandbox');
        $this->app->detectEnvironment(static fn (): string => 'production');
        try {
            $seeder->run();
            $this->fail('Expected RuntimeException when APP_ENV is production.');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('production', $e->getMessage());
        }
        $this->assertSame(0, VtuProduct::query()->count());
    }

    public function test_sandbox_catalogue_visibility_includes_sandbox_and_legacy_and_hides_production(): void
    {
        (new VtuNgSandboxDataPlansSeeder())->run();
        $legacy = $this->createLegacyDataPlan();
        $production = $this->createProductionDataPlan();

        ['user' => $user] = $this->createUserWithWallet();
        Sanctum::actingAs($user);

        $response = $this->getJson('/api/v1/vtu/data/plans');
        $response->assertOk()->assertJsonPath('success', true);

        $codes = collect($response->json('data'))->pluck('code')->all();

        $this->assertCount(12, $codes);
        $this->assertContains('VTUNG-SBX-MTN-100MB', $codes);
        $this->assertContains('VTUNG-SBX-9MOBILE-2GB', $codes);
        $this->assertContains($legacy->code, $codes);
        $this->assertNotContains($production->code, $codes);

        // Internal provider_code and provider_cost_kobo must never leak to clients.
        foreach ($response->json('data') as $item) {
            $this->assertArrayNotHasKey('provider_code', $item);
            $this->assertArrayNotHasKey('provider_cost_kobo', $item);
        }
    }

    public function test_product_catalog_only_enables_purchases_in_nonproduction_vtu_ng_sandbox_mode(): void
    {
        (new VtuNgSandboxDataPlansSeeder())->run();
        ['user' => $user] = $this->createUserWithWallet();
        Sanctum::actingAs($user);

        config()->set('services.vtu.driver', 'vtu_ng');
        $sandbox = $this->getJson('/api/v1/vtu/products?service=data');
        $sandbox->assertOk()->assertJsonPath('data.sandbox_purchases_available', true);

        config()->set('services.vtu_ng.environment', 'production');
        $production = $this->getJson('/api/v1/vtu/products?service=data');
        $production->assertOk()->assertJsonPath('data.sandbox_purchases_available', false);

        config()->set('services.vtu_ng.environment', 'sandbox');
        $this->app->detectEnvironment(static fn (): string => 'production');
        $appProduction = $this->getJson('/api/v1/vtu/products?service=data');
        $appProduction->assertOk()->assertJsonPath('data.sandbox_purchases_available', false);
    }

    public function test_production_excludes_sandbox_products_while_preserving_legacy_null_environment_products(): void
    {
        (new VtuNgSandboxDataPlansSeeder())->run();
        $legacy = $this->createLegacyDataPlan();
        $production = $this->createProductionDataPlan();

        ['user' => $user] = $this->createUserWithWallet();
        Sanctum::actingAs($user);

        // Case 1: Configured provider environment = production.
        config()->set('services.vtu_ng.environment', 'production');
        $respProviderProd = $this->getJson('/api/v1/vtu/data/plans')->assertOk();
        $codesProviderProd = collect($respProviderProd->json('data'))->pluck('code')->all();

        $this->assertEqualsCanonicalizing([$legacy->code, $production->code], $codesProviderProd);

        // Case 2: APP_ENV=production MUST exclude sandbox even if vtu_ng.environment is misconfigured as sandbox.
        config()->set('services.vtu_ng.environment', 'sandbox');
        $this->app->detectEnvironment(static fn (): string => 'production');

        $respAppProd = $this->getJson('/api/v1/vtu/data/plans')->assertOk();
        $codesAppProd = collect($respAppProd->json('data'))->pluck('code')->all();
        $this->assertEqualsCanonicalizing([$legacy->code, $production->code], $codesAppProd);

        $respIndexAppProd = $this->getJson('/api/v1/vtu/products?service=data')->assertOk();
        $indexCodes = collect($respIndexAppProd->json('data.data_plans'))->pluck('code')->all();
        $this->assertEqualsCanonicalizing([$legacy->code, $production->code], $indexCodes);
    }

    public function test_provider_variation_code_mapping_dispatches_exact_sandbox_codes_to_vtu_ng(): void
    {
        (new VtuNgSandboxDataPlansSeeder())->run();

        config()->set('services.vtu.driver', 'vtu_ng');
        config()->set('services.vtu_ng.environment', 'sandbox');

        $vtuNg = new VtuNgProvider([
            'environment' => 'sandbox',
            'base_url' => 'https://sandbox.vtu.ng/v1',
            'api_key' => 'vtu_sk_test_0123456789abcdef',
            'timeout' => 25,
        ]);
        $this->app->instance(VtuProviderInterface::class, $vtuNg);

        Http::fake([
            'https://sandbox.vtu.ng/v1/bills/data' => Http::response([
                'message' => 'Data bundle delivered.',
                'transaction' => [
                    'reference' => 'VTUNG-SBX-REF-001',
                    'status' => ['value' => 'completed'],
                ],
            ], 200),
        ]);

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(500000);
        $service = $this->app->make(VtuPurchaseService::class);

        $resultMtn = $service->purchaseData(
            user: $user,
            productCode: 'VTUNG-SBX-MTN-100MB',
            productId: null,
            expectedNetwork: 'MTN',
            normalizedPhone: '08031234567',
            idempotencyKey: 'idem-map-mtn-100mb',
        );

        $this->assertSame(VtuProviderInterface::OUTCOME_SUCCESS, $resultMtn['outcome']);
        $this->assertSame(10000, $resultMtn['order']->total_charged_kobo);

        $result9mobile = $service->purchaseData(
            user: $user,
            productCode: 'VTUNG-SBX-9MOBILE-1GB',
            productId: null,
            expectedNetwork: '9mobile',
            normalizedPhone: '08091234567',
            idempotencyKey: 'idem-map-9mobile-1gb',
        );

        $this->assertSame(VtuProviderInterface::OUTCOME_SUCCESS, $result9mobile['outcome']);
        $this->assertSame(100000, $result9mobile['order']->total_charged_kobo);

        Http::assertSent(static function (HttpClientRequest $request): bool {
            return $request->url() === 'https://sandbox.vtu.ng/v1/bills/data'
                && $request['network'] === 'mtn'
                && $request['variation_code'] === 'sbx_mtn_100mb';
        });

        Http::assertSent(static function (HttpClientRequest $request): bool {
            return $request->url() === 'https://sandbox.vtu.ng/v1/bills/data'
                && $request['network'] === 't2mobile'
                && $request['variation_code'] === 'sbx_9mobile_1gb';
        });

        $wallet->refresh();
        $this->assertSame(390000, $wallet->available_balance_kobo);
    }

    public function test_purchase_enforces_environment_and_provider_boundaries_before_wallet_debit(): void
    {
        (new VtuNgSandboxDataPlansSeeder())->run();
        $legacy = $this->createLegacyDataPlan();
        $production = $this->createProductionDataPlan();

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(300000);

        // 1. Active driver = null: provider-bound sandbox product is rejected before debit.
        $this->app->instance(VtuProviderInterface::class, new NullVtuProvider());
        $serviceNull = $this->app->make(VtuPurchaseService::class);
        try {
            $serviceNull->purchaseData($user, 'VTUNG-SBX-MTN-100MB', null, 'MTN', '08031234567', 'idem-null-driver');
            $this->fail('Expected WalletSettlementException when VTU driver is null.');
        } catch (WalletSettlementException $e) {
            $this->assertSame(422, $e->httpStatus);
            $this->assertSame('product_provider_mismatch', $e->reasonCode);
        }

        // 2. Sandbox mode blocks production product before debit.
        $this->app->instance(VtuProviderInterface::class, new MockVtuProvider());
        $serviceMock = $this->app->make(VtuPurchaseService::class);
        try {
            $serviceMock->purchaseData($user, $production->code, null, 'MTN', '08031234567', 'idem-prod-in-sbx');
            $this->fail('Expected WalletSettlementException for production product in sandbox mode.');
        } catch (WalletSettlementException $e) {
            $this->assertSame(422, $e->httpStatus);
            $this->assertSame('product_environment_mismatch', $e->reasonCode);
        }

        // 3. Provider environment = production blocks sandbox product before debit.
        config()->set('services.vtu_ng.environment', 'production');
        try {
            $serviceMock->purchaseData($user, 'VTUNG-SBX-MTN-100MB', null, 'MTN', '08031234567', 'idem-sbx-in-prod-cfg');
            $this->fail('Expected WalletSettlementException for sandbox product when vtu_ng.environment is production.');
        } catch (WalletSettlementException $e) {
            $this->assertSame(422, $e->httpStatus);
            $this->assertSame('product_environment_mismatch', $e->reasonCode);
        }

        // 4. APP_ENV=production blocks sandbox product even if vtu_ng.environment is sandbox.
        config()->set('services.vtu_ng.environment', 'sandbox');
        $this->app->detectEnvironment(static fn (): string => 'production');
        try {
            $serviceMock->purchaseData($user, 'VTUNG-SBX-MTN-100MB', null, 'MTN', '08031234567', 'idem-sbx-in-app-prod');
            $this->fail('Expected WalletSettlementException for sandbox product in APP_ENV=production.');
        } catch (WalletSettlementException $e) {
            $this->assertSame(422, $e->httpStatus);
            $this->assertSame('sandbox_product_blocked', $e->reasonCode);
        }

        // 5. Legacy null-environment product remains purchasable without touching sandbox products.
        $wallet->refresh();
        $this->assertSame(300000, $wallet->available_balance_kobo);
        $this->assertSame(0, VtuOrder::query()->count());

        $legacyResult = $serviceMock->purchaseData($user, $legacy->code, null, 'MTN', '08031234567', 'idem-legacy-ok');
        $this->assertSame(VtuProviderInterface::OUTCOME_SUCCESS, $legacyResult['outcome']);
        $wallet->refresh();
        $this->assertSame(255000, $wallet->available_balance_kobo);
    }

    public function test_purchase_rejects_mismatched_provider_name_for_concrete_provider(): void
    {
        $otherProviderProduct = VtuProduct::create([
            'code' => 'OTHER-SBX-MTN-1GB',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => 'other_provider',
            'environment' => VtuProduct::ENV_SANDBOX,
            'provider_code' => 'other_mtn_1gb',
            'name' => 'Other Provider MTN 1GB',
            'provider_cost_kobo' => 50000,
            'customer_price_kobo' => 50000,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        $this->app->instance(VtuProviderInterface::class, new VtuNgProvider([
            'environment' => 'sandbox',
            'base_url' => 'https://sandbox.vtu.ng/v1',
            'api_key' => 'vtu_sk_test_0123456789abcdef',
            'timeout' => 25,
        ]));

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(200000);
        $service = $this->app->make(VtuPurchaseService::class);

        try {
            $service->purchaseData($user, $otherProviderProduct->code, null, 'MTN', '08031234567', 'idem-other-prv');
            $this->fail('Expected WalletSettlementException for mismatched provider.');
        } catch (WalletSettlementException $e) {
            $this->assertSame(422, $e->httpStatus);
            $this->assertSame('product_provider_mismatch', $e->reasonCode);
        }

        $wallet->refresh();
        $this->assertSame(200000, $wallet->available_balance_kobo);
        $this->assertSame(0, VtuOrder::query()->count());
        Http::assertNothingSent();
    }
}
