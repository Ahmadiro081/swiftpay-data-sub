<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\VtuProduct;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AdminServiceProviderTest extends TestCase
{
    use RefreshDatabase;

    private const VTUNG_SECRET = 'vtu_sk_test_super_secret_should_not_leak';
    private const VTUNG_WEBHOOK_SECRET = 'vtung_whsec_super_secret_should_not_leak';
    private const DATASNAP_SECRET = 'ds_live_super_secret_should_not_leak';

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();
    }

    private function createUserWithRole(string $role): User
    {
        $suffix = Str::lower(Str::random(8));

        return User::create([
            'full_name' => ucfirst($role) . ' User',
            'email' => "{$role}-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => $role,
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_super_admin_receives_200_with_both_providers_no_secrets_and_scoped_network_counts(): void
    {
        config()->set('services.vtu.driver', 'datasnap');
        config()->set('services.vtu_ng', [
            'environment' => 'sandbox',
            'base_url' => 'https://sandbox.vtu.ng/v1',
            'api_key' => self::VTUNG_SECRET,
            'webhook_secret' => self::VTUNG_WEBHOOK_SECRET,
        ]);
        config()->set('services.datasnap', [
            'base_url' => 'https://datasnap.ng',
            'api_key' => self::DATASNAP_SECRET,
        ]);

        // Active DataSnap MTN data product (production env)
        VtuProduct::create([
            'code' => 'DS-MTN-1GB',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => null,
            'provider_code' => '424',
            'name' => 'MTN 1GB',
            'customer_price_kobo' => 38000,
            'active' => true,
        ]);

        // Inactive DataSnap MTN data product (must be excluded)
        VtuProduct::create([
            'code' => 'DS-MTN-2GB-INACTIVE',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => null,
            'provider_code' => '174',
            'name' => 'MTN 2GB',
            'customer_price_kobo' => 75000,
            'active' => false,
        ]);

        // Active VTU.ng Airtel airtime product (sandbox env)
        VtuProduct::create([
            'code' => 'VTUNG-AIRTEL-AIRTIME',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'Airtel',
            'provider' => VtuProduct::PROVIDER_VTU_NG,
            'environment' => VtuProduct::ENV_SANDBOX,
            'provider_code' => 'airtel',
            'name' => 'Airtel Airtime',
            'customer_price_kobo' => 0,
            'active' => true,
        ]);

        // Active VTU.ng production product (must be excluded when vtu_ng environment is sandbox in testing)
        VtuProduct::create([
            'code' => 'VTUNG-GLO-PROD-EXCLUDED',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'Glo',
            'provider' => VtuProduct::PROVIDER_VTU_NG,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'provider_code' => 'glo-prod',
            'name' => 'Glo Prod',
            'customer_price_kobo' => 50000,
            'active' => true,
        ]);

        Sanctum::actingAs($this->createUserWithRole('super_admin'));

        $response = $this->getJson('/api/v1/admin/service-providers');

        $response->assertStatus(200)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.active_driver', 'datasnap')
            ->assertJsonPath('data.health_status', 'unverified')
            ->assertJsonPath('data.health_verified', false);

        $rawContent = (string) $response->getContent();
        $this->assertStringNotContainsString(self::VTUNG_SECRET, $rawContent);
        $this->assertStringNotContainsString(self::VTUNG_WEBHOOK_SECRET, $rawContent);
        $this->assertStringNotContainsString(self::DATASNAP_SECRET, $rawContent);

        $providers = collect($response->json('data.providers'))->keyBy('key');
        $this->assertTrue($providers->has('vtu_ng'));
        $this->assertTrue($providers->has('datasnap'));

        // VTU.ng summary
        $vtung = $providers->get('vtu_ng');
        $this->assertFalse($vtung['is_active']);
        $this->assertTrue($vtung['configured']);
        $this->assertSame('sandbox', $vtung['environment']);
        $this->assertSame('unverified', $vtung['health_status']);
        $this->assertFalse($vtung['health_verified']);
        $this->assertSame(1, $vtung['services']['airtime']['active_products']);
        $this->assertSame(0, $vtung['services']['data']['active_products']);

        $vtungGlo = collect($vtung['networks'])->firstWhere('network', 'Glo');
        $this->assertSame(0, $vtungGlo['data_products']);

        // DataSnap summary
        $datasnap = $providers->get('datasnap');
        $this->assertTrue($datasnap['is_active']);
        $this->assertTrue($datasnap['configured']);
        $this->assertSame('production', $datasnap['environment']);
        $this->assertSame('unverified', $datasnap['health_status']);
        $this->assertFalse($datasnap['health_verified']);
        $this->assertSame(1, $datasnap['services']['data']['active_products']);

        $dsMtn = collect($datasnap['networks'])->firstWhere('network', 'MTN');
        $this->assertSame(1, $dsMtn['data_products']);
        $this->assertTrue($dsMtn['available']);
    }

    public function test_regular_admin_and_customer_receive_403(): void
    {
        foreach (['admin', 'customer', 'reseller'] as $role) {
            Sanctum::actingAs($this->createUserWithRole($role));
            $this->getJson('/api/v1/admin/service-providers')->assertStatus(403);
        }
    }
}
