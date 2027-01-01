<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\VtuProduct;
use App\Services\Vtu\AmigoCatalogueSyncService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AmigoCatalogueSyncTest extends TestCase
{
    use RefreshDatabase;

    private function makeSuperAdmin(): User
    {
        return User::create([
            'full_name' => 'Super Admin',
            'email' => 'sa-' . uniqid() . '@example.com',
            'phone' => '0803' . str_pad((string) random_int(1000000, 9999999), 7, '0', STR_PAD_LEFT),
            'password' => 'Password123!',
            'role' => 'super_admin',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(substr(uniqid(), -6)),
        ]);
    }

    public function test_amigo_sync_creates_plans_and_preserves_existing_selling_prices(): void
    {
        config([
            'services.amigo.environment' => 'sandbox',
            'services.amigo.catalog_url' => 'https://amigo.ng/plans_catalog.php',
        ]);

        Http::fake([
            'https://amigo.ng/plans_catalog.php' => Http::sequence()
                ->push([
                    'ok' => true,
                    'MTN' => [
                        ['plan_id' => 1001, 'data_capacity' => 1, 'validity' => 30, 'price' => 429],
                        ['plan_id' => 2020, 'data_capacity' => 0.2, 'validity' => 30, 'price' => 199],
                    ],
                    'Glo' => [
                        ['plan_id' => 194, 'data_capacity' => 1, 'validity' => 30, 'price' => 399],
                    ],
                    'Airtel' => [
                        ['plan_id' => 288, 'data_capacity' => 1, 'validity' => 30, 'price' => 760],
                    ],
                ], 200)
                ->push([
                    'ok' => true,
                    'MTN' => [
                        ['plan_id' => 1001, 'data_capacity' => 1, 'validity' => 30, 'price' => 450],
                    ],
                ], 200),
        ]);

        $sync = app(AmigoCatalogueSyncService::class);
        $first = $sync->syncAllNetworks();

        $this->assertSame(4, $first['totals']['retrieved']);
        $this->assertSame(4, $first['totals']['created']);
        $this->assertSame(0, $first['totals']['updated']);

        $mtn1gb = VtuProduct::query()
            ->where('provider', VtuProduct::PROVIDER_AMIGO)
            ->where('provider_code', '1001')
            ->firstOrFail();

        $this->assertSame('1GB', $mtn1gb->allowance_label);
        $this->assertSame(42900, $mtn1gb->provider_cost_kobo);
        $this->assertFalse($mtn1gb->active);

        // Admin sets custom selling price & activates plan
        $mtn1gb->update([
            'customer_price_kobo' => 50000,
            'reseller_price_kobo' => 47000,
            'active' => true,
        ]);

        // Upstream wholesale price changes on next sync -> selling prices and active MUST stay intact
        $second = $sync->syncAllNetworks();
        $this->assertSame(1, $second['totals']['updated']);

        $mtn1gb->refresh();
        $this->assertSame(45000, $mtn1gb->provider_cost_kobo);
        $this->assertSame(50000, $mtn1gb->customer_price_kobo);
        $this->assertSame(47000, $mtn1gb->reseller_price_kobo);
        $this->assertTrue($mtn1gb->active);

        $this->assertDatabaseHas('audit_logs', [
            'action' => 'amigo.provider_cost_changed',
            'entity_id' => $mtn1gb->id,
        ]);
    }

    public function test_admin_sync_amigo_and_super_admin_comparison_endpoints(): void
    {
        config([
            'services.amigo.environment' => 'sandbox',
            'services.amigo.catalog_url' => 'https://amigo.ng/plans_catalog.php',
        ]);

        VtuProduct::create([
            'code' => 'DS-GLO-1GB-30D',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'Glo',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'provider_code' => '431',
            'name' => 'Glo 1GB Gifting (30 Days)',
            'allowance_label' => '1GB',
            'validity_days' => 30,
            'provider_cost_kobo' => 43500,
            'customer_price_kobo' => 47000,
            'active' => true,
        ]);

        Http::fake([
            'https://amigo.ng/plans_catalog.php' => Http::response([
                'ok' => true,
                'Glo' => [
                    ['plan_id' => 194, 'data_capacity' => 1, 'validity' => 30, 'price' => 399],
                ],
            ], 200),
        ]);

        Sanctum::actingAs($this->makeSuperAdmin());

        $syncRes = $this->postJson('/api/v1/admin/products/sync-amigo');
        $syncRes->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.totals.created', 1);

        $compRes = $this->getJson('/api/v1/admin/service-providers/data-comparison');
        $compRes->assertOk()->assertJsonPath('success', true);

        $gloRow = collect($compRes->json('data.items'))->firstWhere('network', 'Glo');
        $this->assertNotNull($gloRow);
        $this->assertSame(43500, $gloRow['datasnap']['provider_cost_kobo']);
        $this->assertSame(39900, $gloRow['amigo']['provider_cost_kobo']);
        $this->assertSame(-3600, $gloRow['diff_kobo']);
        $this->assertSame('amigo', $gloRow['cheaper_provider']);
    }
}
