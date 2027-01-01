<?php

namespace Tests\Feature;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use App\Services\Vtu\DataSnapProvider;
use App\Services\Vtu\VtuDataProviderSettingService;
use App\Services\Vtu\VtuPurchaseService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SuperAdminDataProviderSwitchTest extends TestCase
{
    use RefreshDatabase;

    private function makeUser(string $role): User
    {
        return User::create([
            'full_name' => ucfirst($role) . ' User',
            'email' => $role . '-' . uniqid() . '@example.com',
            'phone' => '0803' . str_pad((string) random_int(1000000, 9999999), 7, '0', STR_PAD_LEFT),
            'password' => 'Password123!',
            'role' => $role,
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(substr(uniqid(), -6)),
        ]);
    }

    private function configureBothProviders(): void
    {
        config([
            'services.vtu.driver' => 'datasnap',
            'services.datasnap.base_url' => 'https://datasnap.ng',
            'services.datasnap.api_key' => 'ds_secret_key_do_not_expose',
            'services.amigo.base_url' => 'https://amigo.ng/api',
            'services.amigo.api_key' => 'amg_secret_key_do_not_expose',
            'services.amigo.environment' => 'sandbox',
            'services.amigo.live_enabled' => false,
        ]);
    }

    public function test_unauthenticated_and_non_super_admin_cannot_switch_data_provider(): void
    {
        $this->configureBothProviders();

        $this->patchJson('/api/v1/admin/service-providers/data-provider', [
            'provider' => 'amigo',
        ])->assertStatus(401);

        Sanctum::actingAs($this->makeUser('customer'));
        $this->patchJson('/api/v1/admin/service-providers/data-provider', [
            'provider' => 'amigo',
        ])->assertStatus(403);

        Sanctum::actingAs($this->makeUser('admin'));
        $this->patchJson('/api/v1/admin/service-providers/data-provider', [
            'provider' => 'amigo',
        ])->assertStatus(403);
    }

    public function test_super_admin_can_switch_between_datasnap_and_amigo_with_audit_and_security_events(): void
    {
        $this->configureBothProviders();
        Http::fake([
            'https://amigo.ng/api/wallet/' => Http::response(['balance' => 12500], 200),
        ]);

        $superAdmin = $this->makeUser('super_admin');
        Sanctum::actingAs($superAdmin);

        app(VtuDataProviderSettingService::class)->clearCache();

        // Switch DataSnap -> Amigo
        $res1 = $this->patchJson('/api/v1/admin/service-providers/data-provider', [
            'provider' => 'amigo',
        ]);
        $res1->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.active_data_provider', 'amigo')
            ->assertJsonPath('data.previous_data_provider', 'datasnap');

        $this->assertDatabaseHas('audit_logs', [
            'actor_id' => $superAdmin->id,
            'action' => 'admin.vtu.data_provider_switched',
        ]);
        $this->assertDatabaseHas('security_events', [
            'actor_user_id' => $superAdmin->id,
            'event_type' => 'vtu.data_provider.switched',
        ]);

        // Summary endpoint includes active_data_provider, Amigo balance, and never leaks API keys
        $summaryRes = $this->getJson('/api/v1/admin/service-providers');
        $summaryRes->assertOk()
            ->assertJsonPath('data.active_data_provider', 'amigo');
        $rawBody = $summaryRes->getContent();
        $this->assertStringNotContainsString('ds_secret_key_do_not_expose', (string) $rawBody);
        $this->assertStringNotContainsString('amg_secret_key_do_not_expose', (string) $rawBody);

        $providers = collect($summaryRes->json('data.providers'));
        $amigoCard = $providers->firstWhere('key', 'amigo');
        $this->assertNotNull($amigoCard);
        $this->assertTrue($amigoCard['is_active']);
        $this->assertSame(1250000, $amigoCard['balance_kobo']);

        // Switch Amigo -> DataSnap
        $res2 = $this->patchJson('/api/v1/admin/service-providers/data-provider', [
            'provider' => 'datasnap',
        ]);
        $res2->assertOk()
            ->assertJsonPath('data.active_data_provider', 'datasnap')
            ->assertJsonPath('data.previous_data_provider', 'amigo');
    }

    public function test_invalid_or_unconfigured_provider_switch_is_rejected(): void
    {
        $this->configureBothProviders();
        $superAdmin = $this->makeUser('super_admin');
        Sanctum::actingAs($superAdmin);

        $this->patchJson('/api/v1/admin/service-providers/data-provider', [
            'provider' => 'vtu_ng',
        ])->assertStatus(422);

        config(['services.amigo.api_key' => '']);
        $this->patchJson('/api/v1/admin/service-providers/data-provider', [
            'provider' => 'amigo',
        ])->assertStatus(422);
    }

    public function test_airtime_and_pending_datasnap_orders_remain_unaffected_after_switching_to_amigo(): void
    {
        $this->configureBothProviders();
        $this->app->bind(VtuProviderInterface::class, DataSnapProvider::class);

        $customer = $this->makeUser('customer');
        Wallet::create([
            'user_id' => $customer->id,
            'currency' => 'NGN',
            'available_balance_kobo' => 100000,
            'ledger_balance_kobo' => 100000,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        $dsData = VtuProduct::create([
            'code' => 'DS-MTN-1GB',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'provider_code' => '101',
            'name' => 'MTN 1GB DS',
            'customer_price_kobo' => 30000,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        VtuProduct::create([
            'code' => 'DS-AIR-MTN',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'name' => 'MTN Airtime',
            'customer_price_kobo' => 10000,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        Http::fake([
            'https://datasnap.ng/api/data/' => Http::response(['transaction_status' => 2, 'ref' => 'DS-PEND-1'], 200),
            'https://datasnap.ng/api/requery/*' => Http::response(['transaction_status' => 0, 'ref' => 'DS-PEND-1'], 200),
            'https://datasnap.ng/api/airtime/' => Http::response(['transaction_status' => 0, 'ref' => 'DS-AIR-9'], 200),
            'https://amigo.ng/api/wallet/' => Http::response(['balance' => 5000], 200),
        ]);

        $purchaseService = app(VtuPurchaseService::class);
        $pendingDs = $purchaseService->purchaseData($customer, $dsData->code, null, 'MTN', '08031234567', 'idem-ds-pend');
        $this->assertSame(VtuProviderInterface::OUTCOME_PENDING, $pendingDs['outcome']);

        // Super Admin switches DATA provider to Amigo
        Sanctum::actingAs($this->makeUser('super_admin'));
        $this->patchJson('/api/v1/admin/service-providers/data-provider', ['provider' => 'amigo'])
            ->assertOk();

        // Airtime still uses DataSnap, and pending DataSnap order still reconciles via DataSnap
        $airtime = $purchaseService->purchaseAirtime($customer, 'MTN', '08031234567', 10000, 'idem-air-stay');
        $this->assertSame('datasnap', $airtime['order']->metadata['provider'] ?? null);

        $reconciled = $purchaseService->reconcileOrder($pendingDs['order']->reference);
        $this->assertSame(VtuProviderInterface::OUTCOME_SUCCESS, $reconciled['outcome']);
        $this->assertSame(VtuOrder::STATUS_SUCCESSFUL, $reconciled['order']->status);
    }
}
