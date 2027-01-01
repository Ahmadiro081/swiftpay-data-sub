<?php

namespace Tests\Feature;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\VtuProviderException;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use App\Services\Vtu\AmigoProvider;
use App\Services\Vtu\DataSnapProvider;
use App\Services\Vtu\VtuDataProviderSettingService;
use App\Services\Vtu\VtuProviderResolver;
use App\Services\Vtu\VtuPurchaseService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class AmigoDataProviderFoundationTest extends TestCase
{
    use RefreshDatabase;

    private function createFundedCustomer(int $balanceKobo = 500000): User
    {
        $user = User::create([
            'full_name' => 'Test Customer',
            'email' => 'cust-' . uniqid() . '@example.com',
            'phone' => '0803' . str_pad((string) random_int(1000000, 9999999), 7, '0', STR_PAD_LEFT),
            'password' => 'Password123!',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(substr(uniqid(), -6)),
        ]);

        Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => $balanceKobo,
            'ledger_balance_kobo' => $balanceKobo,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        return $user;
    }

    public function test_default_active_data_provider_is_datasnap_and_can_switch_persistently(): void
    {
        $service = app(VtuDataProviderSettingService::class);
        $service->clearCache();

        $this->assertSame('datasnap', $service->getActiveDataProvider());

        $service->setActiveDataProvider('amigo');
        $service->clearCache();

        $this->assertSame('amigo', $service->getActiveDataProvider());
        $this->assertDatabaseHas('vtu_provider_settings', [
            'key' => 'active_data_provider',
            'value' => 'amigo',
        ]);
    }

    public function test_amigo_network_mapping_and_sandbox_live_guard(): void
    {
        $provider = new AmigoProvider([
            'base_url' => 'https://amigo.ng/api',
            'api_key' => 'amg_test_key',
            'environment' => 'sandbox',
            'live_enabled' => false,
        ]);

        $this->assertSame(1, $provider->resolveNetworkId('MTN'));
        $this->assertSame(2, $provider->resolveNetworkId('Glo'));
        $this->assertSame(3, $provider->resolveNetworkId('9mobile'));
        $this->assertSame(4, $provider->resolveNetworkId('Airtel'));

        $blockedLive = new AmigoProvider([
            'base_url' => 'https://amigo.ng/api',
            'api_key' => 'amg_live_key',
            'environment' => 'production',
            'live_enabled' => false,
        ]);

        $this->expectException(VtuProviderException::class);
        $blockedLive->getBalance();
    }

    public function test_amigo_wallet_balance_and_data_purchase_headers(): void
    {
        Http::fake([
            'https://amigo.ng/api/wallet/' => Http::response(['balance' => 4500], 200),
            'https://amigo.ng/api/data/' => Http::response([
                'status' => 'successful',
                'reference' => 'AMG-REF-001',
                'message' => 'Data delivered',
            ], 200),
        ]);

        $provider = new AmigoProvider([
            'base_url' => 'https://amigo.ng/api',
            'api_key' => 'amg_test_123',
            'environment' => 'sandbox',
            'live_enabled' => false,
        ]);

        $balance = $provider->getBalance();
        $this->assertSame(['balance_kobo' => 450000, 'currency' => 'NGN'], $balance);

        $result = $provider->purchaseData('Airtel', '08021234567', '1001', 'DMS-DAT-TEST1', [
            'provider_idempotency_key' => 'idem-uuid-1234',
        ]);

        $this->assertSame(VtuProviderInterface::OUTCOME_SUCCESS, $result['status']);
        $this->assertSame('AMG-REF-001', $result['provider_reference']);

        Http::assertSent(function (HttpClientRequest $req): bool {
            if ($req->url() !== 'https://amigo.ng/api/data/') {
                return true;
            }
            $data = $req->data();

            return $req->hasHeader('X-API-Key', 'amg_test_123')
                && $req->hasHeader('Idempotency-Key', 'idem-uuid-1234')
                && ($data['network'] ?? null) === 4
                && ($data['plan'] ?? null) === 1001;
        });
    }

    public function test_data_purchase_uses_active_data_provider_while_airtime_stays_on_datasnap(): void
    {
        config([
            'services.vtu.driver' => 'datasnap',
            'services.datasnap.base_url' => 'https://datasnap.ng',
            'services.datasnap.api_key' => 'ds_test_key',
            'services.amigo.base_url' => 'https://amigo.ng/api',
            'services.amigo.api_key' => 'amg_test_key',
            'services.amigo.environment' => 'sandbox',
            'services.amigo.live_enabled' => false,
        ]);

        $this->app->bind(VtuProviderInterface::class, DataSnapProvider::class);
        app(VtuDataProviderSettingService::class)->setActiveDataProvider('amigo');

        Http::fake([
            'https://amigo.ng/api/data/' => Http::response([
                'status' => 'successful',
                'reference' => 'AMG-DATA-1',
            ], 200),
            'https://datasnap.ng/api/airtime/' => Http::response([
                'transaction_status' => 0,
                'ref' => 'DS-AIR-1',
            ], 200),
        ]);

        $user = $this->createFundedCustomer();
        $dataProduct = VtuProduct::create([
            'code' => 'AMG-MTN-1GB',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_AMIGO,
            'environment' => VtuProduct::ENV_SANDBOX,
            'provider_code' => '1001',
            'name' => 'MTN 1GB Amigo',
            'customer_price_kobo' => 50000,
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

        $purchaseService = app(VtuPurchaseService::class);
        $dataOutcome = $purchaseService->purchaseData($user, $dataProduct->code, null, 'MTN', '08031234567', 'idem-data-1');
        $airtimeOutcome = $purchaseService->purchaseAirtime($user, 'MTN', '08031234567', 10000, 'idem-air-1');

        $this->assertSame(VtuProviderInterface::OUTCOME_SUCCESS, $dataOutcome['outcome']);
        $this->assertSame('amigo', $dataOutcome['order']->metadata['provider'] ?? null);
        $this->assertSame(VtuProviderInterface::OUTCOME_SUCCESS, $airtimeOutcome['outcome']);
        $this->assertSame('datasnap', $airtimeOutcome['order']->metadata['provider'] ?? null);
    }

    public function test_pending_order_reconciles_with_its_recorded_provider_after_switch_and_protects_uncertain_timeout(): void
    {
        config([
            'services.vtu.driver' => 'datasnap',
            'services.datasnap.base_url' => 'https://datasnap.ng',
            'services.datasnap.api_key' => 'ds_test_key',
            'services.amigo.base_url' => 'https://amigo.ng/api',
            'services.amigo.api_key' => 'amg_test_key',
            'services.amigo.environment' => 'sandbox',
            'services.amigo.live_enabled' => false,
        ]);

        $this->app->bind(VtuProviderInterface::class, DataSnapProvider::class);
        $settingService = app(VtuDataProviderSettingService::class);
        $settingService->setActiveDataProvider('amigo');

        $user = $this->createFundedCustomer(100000);
        $amigoProduct = VtuProduct::create([
            'code' => 'AMG-GLO-1GB',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'Glo',
            'provider' => VtuProduct::PROVIDER_AMIGO,
            'environment' => VtuProduct::ENV_SANDBOX,
            'provider_code' => '2001',
            'name' => 'Glo 1GB Amigo',
            'customer_price_kobo' => 40000,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        Http::fake([
            'https://amigo.ng/api/data/' => fn () => throw new ConnectionException('Timed out'),
            'https://amigo.ng/api/data/status/*' => Http::response([
                'status' => 'successful',
                'reference' => 'AMG-SETTLED-99',
            ], 200),
        ]);

        $purchaseService = app(VtuPurchaseService::class);
        $pending = $purchaseService->purchaseData($user, $amigoProduct->code, null, 'Glo', '08051234567', 'idem-timeout-1');

        $this->assertSame(VtuProviderInterface::OUTCOME_PENDING, $pending['outcome']);
        $this->assertFalse($pending['refunded']);
        $this->assertSame(60000, $pending['wallet']->available_balance_kobo);

        // Switch active DATA provider back to DataSnap; pending Amigo order must still reconcile via Amigo.
        $settingService->setActiveDataProvider('datasnap');
        $reconciled = $purchaseService->reconcileOrder($pending['order']->reference);

        $this->assertSame(VtuProviderInterface::OUTCOME_SUCCESS, $reconciled['outcome']);
        $this->assertSame(VtuOrder::STATUS_SUCCESSFUL, $reconciled['order']->status);
    }

    public function test_amigo_status_query_uses_ref_and_handles_delivered_pending_failed_and_http_errors(): void
    {
        $provider = new AmigoProvider([
            'base_url' => 'https://amigo.ng/api',
            'api_key' => 'amg_test_key',
            'environment' => 'sandbox',
            'live_enabled' => false,
        ]);

        Http::fake([
            'https://amigo.ng/api/data/status/*ref=AMG-20261229222137-SIM*' => Http::response([
                'success' => true,
                'data' => [
                    'status' => 'delivered',
                    'ref' => 'AMG-20261229222137-SIM',
                    'message' => 'Data delivered',
                ],
            ], 200),
            'https://amigo.ng/api/data/status/*ref=AMG-PEND-1*' => Http::response([
                'success' => true,
                'data' => ['status' => 'pending'],
            ], 200),
            'https://amigo.ng/api/data/status/*ref=AMG-FAIL-1*' => Http::response([
                'success' => false,
                'data' => ['status' => 'failed', 'message' => 'Recipient ineligible'],
            ], 200),
            'https://amigo.ng/api/data/status/*ref=AMG-404-1*' => Http::response(['message' => 'Not found'], 404),
            'https://amigo.ng/api/data/status/*ref=AMG-ERR-429*' => Http::response(['message' => 'Temporary error'], 429),
            'https://amigo.ng/api/data/status/*ref=AMG-ERR-500*' => Http::response(['message' => 'Temporary error'], 500),
            'https://amigo.ng/api/data/status/*ref=AMG-TIMEOUT-1*' => fn () => throw new ConnectionException('Timed out'),
        ]);

        // 1. Delivered envelope (production sandbox shape: success: true, data.status: delivered)
        $delivered = $provider->queryTransactionStatus('AMG-20261229222137-SIM');
        $this->assertSame(VtuProviderInterface::OUTCOME_SUCCESS, $delivered['status']);
        $this->assertSame('AMG-20261229222137-SIM', $delivered['provider_reference']);
        Http::assertSent(fn (HttpClientRequest $req): bool => str_contains($req->url(), '/data/status/?ref=AMG-20261229222137-SIM'));

        // 2. Pending
        $pending = $provider->queryTransactionStatus('AMG-PEND-1');
        $this->assertSame(VtuProviderInterface::OUTCOME_PENDING, $pending['status']);

        // 3. Explicit failed
        $failed = $provider->queryTransactionStatus('AMG-FAIL-1');
        $this->assertSame(VtuProviderInterface::OUTCOME_FAILED, $failed['status']);

        // 4. 404 remains pending
        $notFound = $provider->queryTransactionStatus('AMG-404-1');
        $this->assertSame(VtuProviderInterface::OUTCOME_PENDING, $notFound['status']);

        // 5. 429 and 500 throw uncertain VtuProviderException
        foreach ([429, 500] as $code) {
            try {
                $provider->queryTransactionStatus('AMG-ERR-' . $code);
                $this->fail("Expected VtuProviderException for HTTP {$code}");
            } catch (VtuProviderException $e) {
                $this->assertTrue($e->isUncertain);
                $this->assertSame($code, $e->httpStatus);
            }
        }

        // 6. Connection timeout throws uncertain VtuProviderException
        try {
            $provider->queryTransactionStatus('AMG-TIMEOUT-1');
            $this->fail('Expected VtuProviderException for timeout');
        } catch (VtuProviderException $e) {
            $this->assertTrue($e->isUncertain);
            $this->assertSame(504, $e->httpStatus);
        }
    }
}
