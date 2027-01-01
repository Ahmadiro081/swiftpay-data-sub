<?php

namespace Tests\Feature;

use App\Models\VtuProduct;
use App\Services\Vtu\DataSnapPricingPolicyService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class DataSnapPricingPolicyTest extends TestCase
{
    use RefreshDatabase;

    public function test_policy_calculates_exact_customer_reseller_margins_and_rounds_up_to_next_5_naira(): void
    {
        $service = new DataSnapPricingPolicyService();

        // ₦260 MTN (Tier 1: ₦20 cust, 60% = ₦12 -> ₦15 reseller) => 280 / 275
        $mtn1 = $service->calculateForProduct(26000, 'MTN');
        $this->assertSame(28000, $mtn1['customer_price_kobo']);
        $this->assertSame(27500, $mtn1['reseller_price_kobo']);

        // ₦378 MTN (Tier 2: ₦30 cust, 60% = ₦18 -> ₦20 reseller; 378+30=408 -> ₦410, 378+20=398 -> ₦400)
        $mtn2 = $service->calculateForProduct(37800, 'MTN');
        $this->assertSame(41000, $mtn2['customer_price_kobo']);
        $this->assertSame(40000, $mtn2['reseller_price_kobo']);

        // ₦540 Glo (Tier 2: ₦35 cust, 60% = ₦21 -> ₦25 reseller) => 575 / 565
        $glo = $service->calculateForProduct(54000, 'Glo');
        $this->assertSame(57500, $glo['customer_price_kobo']);
        $this->assertSame(56500, $glo['reseller_price_kobo']);

        // ₦1,455 9mobile (Tier 3: ₦55 cust, 60% = ₦33 -> ₦35 reseller) => 1510 / 1490
        $nine = $service->calculateForProduct(145500, '9mobile');
        $this->assertSame(151000, $nine['customer_price_kobo']);
        $this->assertSame(149000, $nine['reseller_price_kobo']);

        // ₦2,500 Airtel (Tier 4: ₦65 cust, 60% = ₦39 -> ₦40 reseller) => 2565 / 2540
        $airtel = $service->calculateForProduct(250000, 'Airtel');
        $this->assertSame(256500, $airtel['customer_price_kobo']);
        $this->assertSame(254000, $airtel['reseller_price_kobo']);

        // ₦5,000 Glo (Tier 5: ₦115 cust, 60% = ₦69 -> ₦70 reseller) => 5115 / 5070
        $glo5 = $service->calculateForProduct(500000, 'Glo');
        $this->assertSame(511500, $glo5['customer_price_kobo']);
        $this->assertSame(507000, $glo5['reseller_price_kobo']);

        // ₦8,000 9mobile (Tier 6: ₦200 cust, 60% = ₦120 -> ₦120 reseller) => 8200 / 8120
        $nine6 = $service->calculateForProduct(800000, '9mobile');
        $this->assertSame(820000, $nine6['customer_price_kobo']);
        $this->assertSame(812000, $nine6['reseller_price_kobo']);
    }

    public function test_apply_datasnap_pricing_dry_run_and_apply_preserve_vtung_active_and_costs(): void
    {
        $ds = VtuProduct::create([
            'code' => 'DS-DATA-MTN-1',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'provider_code' => '423',
            'name' => 'MTN 500MB SME (7 Days)',
            'provider_cost_kobo' => 26000,
            'customer_price_kobo' => 0,
            'active' => false,
        ]);

        $vtung = VtuProduct::create([
            'code' => 'VTU-MTN-1GB',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_VTU_NG,
            'environment' => VtuProduct::ENV_SANDBOX,
            'provider_code' => 'mtn-1gb',
            'name' => 'VTU.ng Plan',
            'provider_cost_kobo' => 30000,
            'customer_price_kobo' => 35000,
            'active' => true,
        ]);

        $this->artisan('vtu:apply-datasnap-pricing --dry-run')->assertSuccessful();
        $ds->refresh();
        $this->assertSame(0, $ds->customer_price_kobo);

        $this->artisan('vtu:apply-datasnap-pricing')->assertSuccessful();
        $ds->refresh();
        $this->assertSame(28000, $ds->customer_price_kobo);
        $this->assertSame(27500, $ds->reseller_price_kobo);
        $this->assertSame(26000, $ds->provider_cost_kobo);
        $this->assertSame('423', $ds->provider_code);
        $this->assertFalse($ds->active);

        $vtung->refresh();
        $this->assertSame(35000, $vtung->customer_price_kobo);
        $this->assertTrue($vtung->active);
    }
}
