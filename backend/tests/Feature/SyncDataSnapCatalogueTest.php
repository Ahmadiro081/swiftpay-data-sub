<?php

namespace Tests\Feature;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Models\AuditLog;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SyncDataSnapCatalogueTest extends TestCase
{
    use RefreshDatabase;

    private const TEST_API_KEY = 'ds_test_catalog_sync_key_only';

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.datasnap', [
            'base_url' => 'https://datasnap.ng',
            'api_key' => self::TEST_API_KEY,
            'timeout' => 25,
            'sync_enabled' => true,
        ]);
    }

    public function test_it_syncs_all_four_networks_uses_plan_id_and_vendor_price_preserves_selling_prices_and_vtu_ng(): void
    {
        // Existing VTU.ng product must remain completely untouched.
        $vtuNgProduct = VtuProduct::create([
            'code' => 'VTU-MTN-1GB',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_VTU_NG,
            'environment' => VtuProduct::ENV_SANDBOX,
            'provider_code' => 'mtn-1gb-350',
            'name' => 'MTN 1GB VTU.ng',
            'provider_cost_kobo' => 30000,
            'customer_price_kobo' => 35000,
            'active' => true,
        ]);

        // Existing DataSnap product must keep its DANMUSA selling prices & active flag.
        $existingDs = VtuProduct::create([
            'code' => 'DS-DATA-MTN-EXISTING',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'provider_code' => '423',
            'name' => 'Old MTN 500MB',
            'provider_cost_kobo' => 24000,
            'customer_price_kobo' => 32000,
            'reseller_price_kobo' => 30000,
            'active' => true,
        ]);

        // Existing DataSnap product missing from upstream response must NOT be deactivated.
        $missingUpstreamDs = VtuProduct::create([
            'code' => 'DS-DATA-MTN-KEEPACTIVE',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'provider_code' => '999',
            'name' => 'Legacy DataSnap Plan',
            'provider_cost_kobo' => 50000,
            'customer_price_kobo' => 60000,
            'active' => true,
        ]);

        Http::fake([
            'https://datasnap.ng/api/data/plans.php*' => function (HttpRequest $request) {
                $this->assertTrue($request->hasHeader('Authorization', 'Token ' . self::TEST_API_KEY));

                $query = [];
                parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);
                $net = (string) ($query['network'] ?? '');

                return match ($net) {
                    '1' => Http::response([
                        'status' => 'success',
                        'plans' => [
                            // Note: id=273 is the confirmed purchase data_plan ID; planId="423" is legacy.
                            // Duplicate id 273 in payload must be safely deduplicated.
                            ['id' => 273, 'planId' => '423', 'name' => '500MB', 'type' => 'SME', 'day' => '7', 'price' => '265', 'vendorPrice' => '260'],
                            ['id' => 273, 'planId' => '423', 'name' => '500MB DUP', 'type' => 'SME', 'day' => '7', 'price' => '999', 'vendorPrice' => '999'],
                            ['id' => 274, 'planId' => '424', 'name' => '1GB', 'type' => 'SME', 'day' => '30', 'price' => '385', 'vendorPrice' => '378'],
                        ],
                    ], 200),
                    '2' => Http::response([
                        'status' => 'success',
                        'plans' => [
                            ['id' => 301, 'planId' => '501', 'name' => '1GB', 'type' => 'Corporate', 'day' => '30', 'price' => '400', 'vendorPrice' => '390'],
                        ],
                    ], 200),
                    '3' => Http::response([
                        'status' => 'success',
                        'plans' => [
                            ['id' => 401, 'planId' => '601', 'name' => '2GB', 'type' => 'Gifting', 'day' => '30', 'price' => '550', 'vendorPrice' => '540'],
                        ],
                    ], 200),
                    '4' => Http::response([
                        'status' => 'success',
                        'plans' => [
                            ['id' => 501, 'planId' => '701', 'name' => '1.5GB', 'type' => 'SME', 'day' => '30', 'price' => '450', 'vendorPrice' => '440'],
                        ],
                    ], 200),
                    default => Http::response(['status' => 'error'], 404),
                };
            },
        ]);

        $this->artisan('vtu:sync-datasnap-catalogue')
            ->assertSuccessful();

        // Existing plan migrated from legacy planId ("423") to DataSnap `id` ("273"), updated with vendorPrice (260 NGN -> 26000 kobo) & metadata, selling prices preserved.
        $existingDs->refresh();
        $this->assertSame('273', $existingDs->provider_code);
        $this->assertSame('MTN 500MB SME (7 Days)', $existingDs->name);
        $this->assertSame('SME', $existingDs->category);
        $this->assertSame(7, $existingDs->validity_days);
        $this->assertSame(26000, $existingDs->provider_cost_kobo);
        $this->assertSame(32000, $existingDs->customer_price_kobo);
        $this->assertSame(30000, $existingDs->reseller_price_kobo);
        $this->assertTrue($existingDs->active);

        // Missing plan was NOT auto-deactivated.
        $missingUpstreamDs->refresh();
        $this->assertTrue($missingUpstreamDs->active);

        // New plan stored with DataSnap `id` ("274", NOT planId "424"), zero selling price, vendor cost preserved, and inactive.
        $newMtn = VtuProduct::query()
            ->where('provider', VtuProduct::PROVIDER_DATASNAP)
            ->where('network', 'MTN')
            ->where('provider_code', '274')
            ->first();
        $this->assertNotNull($newMtn);
        $this->assertNotSame('274', $newMtn->id);
        $this->assertNotSame('424', $newMtn->provider_code);
        $this->assertSame(37800, $newMtn->provider_cost_kobo);
        $this->assertSame(0, $newMtn->customer_price_kobo);
        $this->assertSame(0, $newMtn->reseller_price_kobo);
        $this->assertFalse($newMtn->active);

        // Audit log recorded for existing product whose provider_cost_kobo changed (24000 -> 26000).
        $costAudit = AuditLog::query()
            ->where('action', 'datasnap.provider_cost_changed')
            ->where('entity_id', $existingDs->id)
            ->first();
        $this->assertNotNull($costAudit);
        $this->assertSame(24000, $costAudit->old_values['provider_cost_kobo'] ?? null);
        $this->assertSame(26000, $costAudit->new_values['provider_cost_kobo'] ?? null);
        $this->assertSame('MTN', $costAudit->new_values['network'] ?? null);
        $this->assertSame('273', $costAudit->new_values['provider_code'] ?? null);

        // All 4 networks synced cleanly using DataSnap `id`.
        $this->assertDatabaseHas('vtu_products', ['provider' => 'datasnap', 'network' => 'Airtel', 'provider_code' => '301']);
        $this->assertDatabaseHas('vtu_products', ['provider' => 'datasnap', 'network' => 'Glo', 'provider_code' => '401']);
        $this->assertDatabaseHas('vtu_products', ['provider' => 'datasnap', 'network' => '9mobile', 'provider_code' => '501']);

        // VTU.ng product remained untouched.
        $vtuNgProduct->refresh();
        $this->assertTrue($vtuNgProduct->active);
        $this->assertSame('mtn-1gb-350', $vtuNgProduct->provider_code);
    }

    public function test_it_makes_no_database_changes_if_any_network_request_fails(): void
    {
        Http::fake([
            'https://datasnap.ng/api/data/plans.php*' => function (HttpRequest $request) {
                $query = [];
                parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);
                if (($query['network'] ?? '') === '1') {
                    return Http::response([
                        'status' => 'success',
                        'plans' => [
                            ['id' => 273, 'planId' => '423', 'name' => '500MB', 'type' => 'SME', 'day' => '7', 'vendorPrice' => '260'],
                        ],
                    ], 200);
                }

                return Http::response(['message' => 'Upstream error'], 502);
            },
        ]);

        $this->artisan('vtu:sync-datasnap-catalogue')
            ->assertFailed();

        $this->assertSame(0, VtuProduct::query()->where('provider', VtuProduct::PROVIDER_DATASNAP)->count());
    }

    public function test_unpriced_datasnap_data_product_cannot_be_activated_until_selling_price_is_set(): void
    {
        $admin = User::create([
            'full_name' => 'Pricing Admin',
            'email' => 'pricing-admin-' . Str::random(6) . '@danmusa.test',
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => 'admin',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $product = VtuProduct::create([
            'code' => 'DS-DATA-MTN-UNPRICED',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'provider_code' => '424',
            'name' => 'MTN 1GB SME',
            'provider_cost_kobo' => 37800,
            'customer_price_kobo' => 0,
            'active' => false,
        ]);

        Sanctum::actingAs($admin);

        // Cannot activate via updateStatus() while customer_price_kobo is 0.
        $this->patchJson("/api/v1/admin/products/{$product->id}/status", [
            'active' => true,
        ])->assertStatus(422);

        $product->refresh();
        $this->assertFalse($product->active);

        // Cannot activate via update() while customer_price_kobo remains 0.
        $this->patchJson("/api/v1/admin/products/{$product->id}", [
            'active' => true,
        ])->assertStatus(422);

        // Admin can update DataSnap product selling price, then activate.
        $this->patchJson("/api/v1/admin/products/{$product->id}", [
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'customer_price_kobo' => 45000,
            'reseller_price_kobo' => 42000,
        ])->assertStatus(200)
            ->assertJsonPath('data.product.customer_price_kobo', 45000);

        $this->patchJson("/api/v1/admin/products/{$product->id}/status", [
            'active' => true,
        ])->assertStatus(200)
            ->assertJsonPath('data.product.active', true);
    }

    public function test_datasnap_production_products_work_with_vtung_sandbox_and_zero_price_purchase_is_blocked(): void
    {
        config()->set('services.vtu.driver', 'datasnap');
        config()->set('services.vtu_ng.environment', 'sandbox');
        config()->set('services.datasnap', [
            'base_url' => 'https://datasnap.ng',
            'api_key' => self::TEST_API_KEY,
            'timeout' => 25,
            'sync_enabled' => true,
        ]);
        $this->app->forgetInstance(VtuProviderInterface::class);

        $this->assertFalse(VtuProduct::allowsSandboxCatalog('datasnap'));
        $this->assertTrue(VtuProduct::allowsSandboxCatalog('vtu_ng'));

        $customer = User::create([
            'full_name' => 'DataSnap Buyer',
            'email' => 'ds-buyer-' . Str::random(6) . '@danmusa.test',
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'transaction_pin_hash' => bcrypt('1234'),
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        Wallet::create([
            'user_id' => $customer->id,
            'currency' => 'NGN',
            'available_balance_kobo' => 100000,
            'ledger_balance_kobo' => 100000,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        VtuProduct::create([
            'code' => 'DS-MTN-PRICED',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'provider_code' => '424',
            'name' => 'MTN 1GB SME',
            'provider_cost_kobo' => 37800,
            'customer_price_kobo' => 45000,
            'active' => true,
        ]);

        VtuProduct::create([
            'code' => 'DS-MTN-ZERO',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'provider_code' => '425',
            'name' => 'MTN Zero Price',
            'provider_cost_kobo' => 37800,
            'customer_price_kobo' => 0,
            'active' => true,
        ]);

        Http::fake([
            'https://datasnap.ng/api/data/*' => Http::response([
                'transaction_status' => 0,
                'message' => 'Delivered',
            ], 200),
        ]);

        Sanctum::actingAs($customer);

        // Priced production DataSnap plan is visible even though VTU_NG_ENVIRONMENT=sandbox, zero-price is excluded.
        $plansRes = $this->getJson('/api/v1/vtu/data/plans?network=MTN');
        $plansRes->assertStatus(200);
        $codes = collect($plansRes->json('data'))->pluck('code')->all();
        $this->assertContains('DS-MTN-PRICED', $codes);
        $this->assertNotContains('DS-MTN-ZERO', $codes);

        // Purchasing zero-price plan is rejected.
        $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/data', [
                'product_code' => 'DS-MTN-ZERO',
                'network' => 'MTN',
                'phone' => '08031234567',
                'transaction_pin' => '1234',
            ])->assertStatus(422);

        // Purchasing priced production DataSnap plan succeeds.
        $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/data', [
                'product_code' => 'DS-MTN-PRICED',
                'network' => 'MTN',
                'phone' => '08031234567',
                'transaction_pin' => '1234',
            ])->assertStatus(201)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_SUCCESSFUL);
    }

    public function test_transient_connection_timeout_retries_once_and_persistent_timeout_rolls_back_atomically(): void
    {
        // 1. Transient timeout on network=1 recovers on retry and syncs all 4 networks.
        $attemptMtn = 0;
        Http::fake([
            'https://datasnap.ng/api/data/plans.php*' => function (HttpRequest $request) use (&$attemptMtn) {
                $query = [];
                parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);
                $net = (string) ($query['network'] ?? '');

                if ($net === '1') {
                    $attemptMtn++;
                    if ($attemptMtn === 1) {
                        throw new \Illuminate\Http\Client\ConnectionException('Transient timeout');
                    }
                }

                return Http::response([
                    'status' => 'success',
                    'plans' => [
                        ['id' => 100 + (int) $net, 'planId' => "90{$net}", 'name' => '1GB', 'type' => 'SME', 'day' => '30', 'vendorPrice' => '350'],
                    ],
                ], 200);
            },
        ]);

        $this->artisan('vtu:sync-datasnap-catalogue')->assertSuccessful();
        $this->assertSame(2, $attemptMtn);
        $this->assertSame(4, VtuProduct::query()->where('provider', VtuProduct::PROVIDER_DATASNAP)->count());

        // 2. Persistent timeout on network=3 leaves existing catalogue untouched (no partial updates).
        Http::fake([
            'https://datasnap.ng/api/data/plans.php*' => function (HttpRequest $request) {
                $query = [];
                parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);
                $net = (string) ($query['network'] ?? '');

                if ($net === '3') {
                    throw new \Illuminate\Http\Client\ConnectionException('Persistent timeout');
                }

                return Http::response([
                    'status' => 'success',
                    'plans' => [
                        ['id' => 200 + (int) $net, 'planId' => "90{$net}", 'name' => '2GB UPDATED', 'type' => 'SME', 'day' => '30', 'vendorPrice' => '999'],
                    ],
                ], 200);
            },
        ]);

        $this->artisan('vtu:sync-datasnap-catalogue')->assertFailed();

        // Previous cost (35000 kobo) was not overwritten by partial update.
        $mtn = VtuProduct::query()
            ->where('provider', VtuProduct::PROVIDER_DATASNAP)
            ->where('network', 'MTN')
            ->where('provider_code', '101')
            ->firstOrFail();
        $this->assertSame(35000, $mtn->provider_cost_kobo);
    }

    public function test_fetch_data_plans_uses_guzzle_force_ip_resolve_v4_without_curl_conflict(): void
    {
        Http::fake([
            'https://datasnap.ng/api/data/plans.php*' => Http::response([
                'status' => 'success',
                'plans' => [
                    ['id' => 273, 'planId' => '423', 'name' => '500MB', 'type' => 'SME', 'day' => '7', 'vendorPrice' => '260'],
                ],
            ], 200),
        ]);

        /** @var \App\Services\Vtu\DataSnapProvider $provider */
        $provider = $this->app->make(\App\Services\Vtu\DataSnapProvider::class);
        $plans = $provider->fetchDataPlans('MTN');

        $this->assertCount(1, $plans);
        $this->assertSame('273', $plans[0]['variation_code']);

        // Verify source does not pass raw CURLOPT_IPRESOLVE and uses force_ip_resolve => 'v4'.
        $source = file_get_contents(app_path('Services/Vtu/DataSnapProvider.php')) ?: '';
        $this->assertStringNotContainsString('CURLOPT_IPRESOLVE', $source);
        $this->assertStringContainsString("'force_ip_resolve' => 'v4'", $source);
    }

    public function test_sync_command_respects_sync_enabled_flag_and_six_hour_schedule(): void
    {
        config()->set('services.datasnap.sync_enabled', false);
        $this->artisan('vtu:sync-datasnap-catalogue')->assertFailed();

        $schedule = $this->app->make(\Illuminate\Console\Scheduling\Schedule::class);
        $event = collect($schedule->events())->first(
            fn ($e): bool => str_contains((string) $e->command, 'vtu:sync-datasnap-catalogue')
        );

        $this->assertNotNull($event);
        $this->assertSame('0 */6 * * *', $event->expression);
        $this->assertTrue($event->withoutOverlapping);
        $this->assertFalse($event->filtersPass($this->app));

        config()->set('services.datasnap.sync_enabled', true);
        $this->assertTrue($event->filtersPass($this->app));
    }

    public function test_cross_network_legacy_plan_id_collision_migrates_without_unique_constraint_violation(): void
    {
        $nineMobileLegacy = VtuProduct::create([
            'code' => 'DS-DATA-9MOBILE-LEGACY',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => '9mobile',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'provider_code' => '465',
            'name' => '9mobile 500MB SME (7 Days)',
            'provider_cost_kobo' => 25000,
            'customer_price_kobo' => 30000,
            'reseller_price_kobo' => 28000,
            'active' => true,
        ]);

        Http::fake([
            'https://datasnap.ng/api/data/plans.php*' => function (HttpRequest $request) {
                $query = [];
                parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);
                $net = (string) ($query['network'] ?? '');

                return match ($net) {
                    '1' => Http::response(['status' => 'success', 'plans' => [['id' => 273, 'planId' => '423', 'name' => '500MB', 'type' => 'SME', 'day' => '7', 'vendorPrice' => '260']]], 200),
                    '2' => Http::response(['status' => 'success', 'plans' => [['id' => 362, 'planId' => '112', 'name' => '500MB', 'type' => 'SME', 'day' => '7', 'vendorPrice' => '210']]], 200),
                    '3' => Http::response(['status' => 'success', 'plans' => [['id' => 465, 'planId' => '449', 'name' => '1GB', 'type' => 'Gifting', 'day' => '30', 'vendorPrice' => '300']]], 200),
                    '4' => Http::response(['status' => 'success', 'plans' => [['id' => 473, 'planId' => '465', 'name' => '500MB', 'type' => 'SME', 'day' => '7', 'vendorPrice' => '250']]], 200),
                    default => Http::response(['status' => 'error'], 404),
                };
            },
        ]);

        $this->artisan('vtu:sync-datasnap-catalogue')->assertSuccessful();

        $nineMobileLegacy->refresh();
        $this->assertSame('473', $nineMobileLegacy->provider_code);
        $this->assertSame(30000, $nineMobileLegacy->customer_price_kobo);
        $this->assertTrue($nineMobileLegacy->active);

        $this->assertDatabaseHas('vtu_products', [
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'network' => 'Glo',
            'provider_code' => '465',
        ]);
    }
}
