<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\VtuProduct;
use Database\Seeders\ProductionAirtimeNetworksSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ProductionAirtimeSeederTest extends TestCase
{
    use RefreshDatabase;

    public function test_production_airtime_seeder_populates_all_networks_for_datasnap_and_vtung(): void
    {
        $this->seed(ProductionAirtimeNetworksSeeder::class);
        // Running twice must remain idempotent.
        $this->seed(ProductionAirtimeNetworksSeeder::class);

        $this->assertSame(
            4,
            VtuProduct::query()
                ->where('service', VtuProduct::SERVICE_AIRTIME)
                ->where('provider', VtuProduct::PROVIDER_DATASNAP)
                ->where('environment', VtuProduct::ENV_PRODUCTION)
                ->where('active', true)
                ->count()
        );

        $this->assertSame(
            4,
            VtuProduct::query()
                ->where('service', VtuProduct::SERVICE_AIRTIME)
                ->where('provider', VtuProduct::PROVIDER_VTU_NG)
                ->where('environment', VtuProduct::ENV_PRODUCTION)
                ->where('active', true)
                ->count()
        );

        config()->set('services.vtu.driver', 'datasnap');

        $user = User::create([
            'full_name' => 'Airtime Test User',
            'email' => 'airtime-' . Str::random(6) . '@danmusa.test',
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        Sanctum::actingAs($user);

        $res = $this->getJson('/api/v1/vtu/products?service=airtime');
        $res->assertStatus(200)
            ->assertJsonCount(4, 'data.airtime_networks');
    }
}
