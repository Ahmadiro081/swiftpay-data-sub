<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\Vtu\DataSnapProvider;
use App\Services\Vtu\VtuDataProviderSettingService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class DataSnapLastKnownBalanceTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Http::preventStrayRequests();
    }

    private function makeProvider(): DataSnapProvider
    {
        return new DataSnapProvider([
            'base_url' => 'https://datasnap.ng',
            'api_key' => 'ds_test_key_should_not_leak',
            'timeout' => 15,
        ]);
    }

    private function createSuperAdmin(): User
    {
        $suffix = Str::lower(Str::random(8));

        return User::create([
            'full_name' => 'Super Admin',
            'email' => "superadmin-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => 'super_admin',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_extracts_balance_after_from_purchase_and_newbal_from_requery(): void
    {
        Http::fake([
            'https://datasnap.ng/api/data/*' => Http::response([
                'transaction_status' => 0,
                'ref' => 'DMS-TX-1',
                'balance_after' => '4750.50',
                'message' => 'Success',
            ], 200),
            'https://datasnap.ng/api/requery/*' => Http::response([
                'transaction_status' => 0,
                'ref' => 'DMS-TX-1',
                'data' => [
                    'transaction_status' => 0,
                    'newbal' => '12000',
                ],
                'message' => 'Success',
            ], 200),
        ]);

        $provider = $this->makeProvider();
        $settings = app(VtuDataProviderSettingService::class);

        $provider->purchaseData('MTN', '08031234567', '214', 'DMS-TX-1');
        $afterPurchase = $settings->getDataSnapLastKnownBalance();
        $this->assertSame(475050, $afterPurchase['balance_kobo']);
        $this->assertSame('NGN', $afterPurchase['currency']);
        $this->assertSame('transaction', $afterPurchase['source']);
        $this->assertNotEmpty($afterPurchase['observed_at']);

        $provider->queryTransactionStatus('DMS-TX-1');
        $afterRequery = $settings->getDataSnapLastKnownBalance();
        $this->assertSame(1200000, $afterRequery['balance_kobo']);
        $this->assertSame('requery', $afterRequery['source']);
        $this->assertNotEmpty($afterRequery['observed_at']);
    }

    public function test_never_overwrites_valid_balance_with_null_or_invalid_values(): void
    {
        Http::fake([
            'https://datasnap.ng/api/data/*' => Http::sequence()
                ->push([
                    'transaction_status' => 0,
                    'ref' => 'DMS-TX-VALID',
                    'balance_after' => '3500.25',
                ], 200)
                ->push([
                    'transaction_status' => 2,
                    'ref' => 'DMS-TX-NO-BAL',
                    'message' => 'Processing',
                ], 200)
                ->push([
                    'transaction_status' => 0,
                    'ref' => 'DMS-TX-BAD-BAL',
                    'balance_after' => 'not-a-number',
                    'newbal' => '-100.00',
                ], 200),
        ]);

        $provider = $this->makeProvider();
        $settings = app(VtuDataProviderSettingService::class);

        $provider->purchaseData('MTN', '08031234567', '214', 'DMS-TX-VALID');
        $this->assertSame(350025, $settings->getDataSnapLastKnownBalance()['balance_kobo']);

        $provider->purchaseData('MTN', '08031234567', '214', 'DMS-TX-NO-BAL');
        $this->assertSame(350025, $settings->getDataSnapLastKnownBalance()['balance_kobo']);

        $provider->purchaseData('MTN', '08031234567', '214', 'DMS-TX-BAD-BAL');
        $this->assertSame(350025, $settings->getDataSnapLastKnownBalance()['balance_kobo']);
    }

    public function test_zero_naira_balance_is_valid_and_negative_values_are_rejected(): void
    {
        $this->assertSame(0, DataSnapProvider::observedBalanceToKobo('0.00'));
        $this->assertSame(0, DataSnapProvider::observedBalanceToKobo(0));
        $this->assertSame(15050, DataSnapProvider::observedBalanceToKobo('150.5'));
        $this->assertNull(DataSnapProvider::observedBalanceToKobo('-10.00'));
        $this->assertNull(DataSnapProvider::observedBalanceToKobo('abc'));
        $this->assertNull(DataSnapProvider::observedBalanceToKobo(null));
        $this->assertNull(DataSnapProvider::observedBalanceToKobo(false));
    }

    public function test_super_admin_service_providers_summary_distinguishes_datasnap_last_known_from_amigo_live(): void
    {
        config()->set('services.datasnap', [
            'base_url' => 'https://datasnap.ng',
            'api_key' => 'ds_test_key_should_not_leak',
        ]);
        config()->set('services.amigo', [
            'environment' => 'sandbox',
            'live_enabled' => false,
            'base_url' => 'https://amigo.ng/api',
            'api_key' => 'amg_test_key_should_not_leak',
        ]);

        Http::fake([
            'https://amigo.ng/api/wallet/*' => Http::response([
                'success' => true,
                'data' => [
                    'wallet_balance' => 1000000,
                    'currency' => 'NGN',
                ],
            ], 200),
        ]);

        Sanctum::actingAs($this->createSuperAdmin());

        $initial = $this->getJson('/api/v1/admin/service-providers');
        $initial->assertStatus(200);

        $providersInitial = collect($initial->json('data.providers'))->keyBy('key');
        $this->assertFalse($providersInitial['datasnap']['supports_balance']);
        $this->assertSame('last_known', $providersInitial['datasnap']['balance_mode']);
        $this->assertNull($providersInitial['datasnap']['balance_kobo']);
        $this->assertNull($providersInitial['datasnap']['balance_observed_at']);
        $this->assertNull($providersInitial['datasnap']['balance_source']);

        $this->assertTrue($providersInitial['amigo']['supports_balance']);
        $this->assertSame('live', $providersInitial['amigo']['balance_mode']);
        $this->assertSame('live_api', $providersInitial['amigo']['balance_source']);

        app(VtuDataProviderSettingService::class)->recordDataSnapObservedBalance(475050, 'transaction');

        $after = $this->getJson('/api/v1/admin/service-providers');
        $after->assertStatus(200);

        $providersAfter = collect($after->json('data.providers'))->keyBy('key');
        $this->assertFalse($providersAfter['datasnap']['supports_balance']);
        $this->assertSame('last_known', $providersAfter['datasnap']['balance_mode']);
        $this->assertSame(475050, $providersAfter['datasnap']['balance_kobo']);
        $this->assertSame('NGN', $providersAfter['datasnap']['balance_currency']);
        $this->assertSame('transaction', $providersAfter['datasnap']['balance_source']);
        $this->assertNotEmpty($providersAfter['datasnap']['balance_observed_at']);
    }
}
