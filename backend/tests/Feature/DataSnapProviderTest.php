<?php

namespace Tests\Feature;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\VtuProviderException;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\Vtu\DataSnapProvider;
use App\Services\Vtu\VtuPurchaseService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class DataSnapProviderTest extends TestCase
{
    use RefreshDatabase;

    private const TEST_API_KEY = 'ds_test_secret_key_for_unit_tests_only';

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();
    }

    private function activateDataSnap(): void
    {
        config()->set('services.vtu.driver', 'datasnap');
        config()->set('services.datasnap', [
            'base_url' => 'https://datasnap.ng',
            'api_key' => self::TEST_API_KEY,
            'timeout' => 25,
        ]);
        $this->app->forgetInstance(VtuProviderInterface::class);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(int $balanceKobo = 1000000): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => 'DataSnap Test User',
            'email' => "datasnap-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'transaction_pin_hash' => bcrypt('1234'),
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

    private function seedDataSnapProducts(): array
    {
        $airtimeMtn = VtuProduct::create([
            'code' => 'MTN-AIRTIME-DS',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'provider_code' => '1',
            'name' => 'MTN Airtime',
            'customer_price_kobo' => 0,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        $airtimeAirtel = VtuProduct::create([
            'code' => 'AIRTEL-AIRTIME-DS',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'Airtel',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'provider_code' => '2',
            'name' => 'Airtel Airtime',
            'customer_price_kobo' => 0,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        $data = VtuProduct::create([
            'code' => 'MTN-1GB-DS',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'provider_code' => '214',
            'name' => 'MTN 1GB SME - 30 Days',
            'allowance_label' => '1GB',
            'validity_days' => 30,
            'customer_price_kobo' => 35000,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        return compact('airtimeMtn', 'airtimeAirtel', 'data');
    }

    public function test_configuration_validation_and_amount_conversion(): void
    {
        $missingKey = new DataSnapProvider([
            'base_url' => 'https://datasnap.ng',
            'api_key' => '',
        ]);

        try {
            $missingKey->purchaseAirtime('MTN', '08012345678', 50000, 'DMS-AIR-TEST1');
            $this->fail('Expected missing API key to fail closed.');
        } catch (VtuProviderException $e) {
            $this->assertFalse($e->isUncertain);
            $this->assertSame(503, $e->httpStatus);
        }

        $this->assertSame(500, DataSnapProvider::koboToNgnMajor(50000));
        $this->assertSame('125.50', DataSnapProvider::koboToNgnMajor(12550));
        $this->assertSame(35000, DataSnapProvider::ngnMajorToKobo('350'));
        $this->assertSame(12550, DataSnapProvider::ngnMajorToKobo('125.50'));
    }

    public function test_network_mapping_and_data_plans_retrieval(): void
    {
        $this->activateDataSnap();

        Http::fake([
            'https://datasnap.ng/api/data/plans.php*' => Http::response([
                'data' => [
                    ['id' => 101, 'name' => 'MTN 1GB', 'amount' => 300],
                    ['plan_id' => '102', 'size' => '2GB', 'validity' => '30 days', 'price' => '600.50'],
                ],
            ], 200),
        ]);

        /** @var DataSnapProvider $provider */
        $provider = $this->app->make(VtuProviderInterface::class);
        $this->assertSame('datasnap', $provider->providerName());

        $plans = $provider->fetchDataPlans('9mobile');
        $this->assertCount(2, $plans);
        $this->assertSame('101', $plans[0]['variation_code']);
        $this->assertSame(30000, $plans[0]['amount_kobo']);
        $this->assertSame('2GB (30 days)', $plans[1]['name']);
        $this->assertSame(60050, $plans[1]['amount_kobo']);

        Http::assertSent(function (Request $request): bool {
            return $request->method() === 'GET'
                && str_starts_with($request->url(), 'https://datasnap.ng/api/data/plans.php')
                && str_contains($request->url(), 'network=4')
                && $request->hasHeader('Authorization', 'Token ' . self::TEST_API_KEY);
        });
    }

    public function test_successful_airtime_and_data_purchases_use_token_auth_kobo_to_ngn_and_danmusa_ref(): void
    {
        $this->activateDataSnap();
        $this->seedDataSnapProducts();
        ['user' => $user] = $this->createUserWithWallet(500000);

        Http::fake([
            'https://datasnap.ng/api/airtime/*' => Http::response([
                'transaction_status' => 0,
                'message' => 'Airtime delivered',
            ], 200),
            'https://datasnap.ng/api/data/*' => Http::response([
                'transaction_status' => '0',
                'message' => 'Data bundle delivered',
            ], 200),
        ]);

        Sanctum::actingAs($user);

        $airtimeRes = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/airtime', [
                'transaction_pin' => '1234',
                'network' => 'Airtel',
                'phone' => '08031234567',
                'amount' => 500,
            ]);

        $airtimeRes->assertStatus(201)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_SUCCESSFUL);

        $airtimeOrderRef = (string) $airtimeRes->json('data.order.reference');

        $dataRes = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/data', [
                'transaction_pin' => '1234',
                'product_code' => 'MTN-1GB-DS',
                'network' => 'MTN',
                'phone' => '08031234567',
            ]);

        $dataRes->assertStatus(201)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_SUCCESSFUL);

        $dataOrderRef = (string) $dataRes->json('data.order.reference');

        Http::assertSent(function (Request $request) use ($airtimeOrderRef): bool {
            return $request->method() === 'POST'
                && $request->url() === 'https://datasnap.ng/api/airtime/'
                && $request->header('Authorization') === ['Token ' . self::TEST_API_KEY]
                && $request['network'] === 2
                && $request['phone'] === '08031234567'
                && $request['amount'] === 500
                && $request['airtime_type'] === 'VTU'
                && $request['ref'] === $airtimeOrderRef;
        });

        Http::assertSent(function (Request $request) use ($dataOrderRef): bool {
            return $request->method() === 'POST'
                && $request->url() === 'https://datasnap.ng/api/data/'
                && $request->header('Authorization') === ['Token ' . self::TEST_API_KEY]
                && $request['network'] === 1
                && $request['phone'] === '08031234567'
                && $request['data_plan'] === 214
                && $request['ref'] === $dataOrderRef;
        });
    }

    public function test_failed_transaction_status_1_refunds_wallet_once(): void
    {
        $this->activateDataSnap();
        $this->seedDataSnapProducts();
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(100000);

        Http::fake([
            'https://datasnap.ng/api/data/*' => Http::response([
                'transaction_status' => 1,
                'message' => 'Destination number rejected',
            ], 200),
        ]);

        Sanctum::actingAs($user);

        $res = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/data', [
                'transaction_pin' => '1234',
                'product_code' => 'MTN-1GB-DS',
                'network' => 'MTN',
                'phone' => '08031234567',
            ]);

        $res->assertStatus(502)
            ->assertJsonPath('data.refunded', true)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_REVERSED);

        $wallet->refresh();
        $this->assertSame(100000, $wallet->available_balance_kobo);
        $this->assertSame(1, WalletTransaction::query()->where('user_id', $user->id)->where('direction', 'credit')->count());
    }

    public function test_pending_status_2_and_5_timeout_and_5xx_remain_pending_without_refund(): void
    {
        $this->activateDataSnap();
        $this->seedDataSnapProducts();
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(200000);
        Sanctum::actingAs($user);

        Http::fake([
            'https://datasnap.ng/api/data/*' => Http::sequence()
                ->push(['transaction_status' => 2, 'message' => 'Processing'], 200)
                ->push(['transaction_status' => 5, 'message' => 'Queued'], 200)
                ->push(['message' => 'Upstream gateway error'], 502)
                ->whenEmpty(fn () => throw new ConnectionException('Read timed out')),
        ]);

        foreach ([1, 2, 3, 4] as $attempt) {
            $res = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
                ->postJson('/api/v1/vtu/orders/data', [
                    'transaction_pin' => '1234',
                    'product_code' => 'MTN-1GB-DS',
                    'network' => 'MTN',
                    'phone' => '08031234567',
                ]);

            $res->assertStatus(202)
                ->assertJsonPath('data.refunded', false)
                ->assertJsonPath('data.order.status', VtuOrder::STATUS_PENDING);
        }

        $wallet->refresh();
        $this->assertSame(200000 - (4 * 35000), $wallet->available_balance_kobo);
        $this->assertSame(0, WalletTransaction::query()->where('user_id', $user->id)->where('type', 'credit')->count());
    }

    public function test_authentication_failure_does_not_leak_api_key(): void
    {
        $this->activateDataSnap();
        $this->seedDataSnapProducts();
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(100000);

        Http::fake([
            'https://datasnap.ng/api/airtime/*' => Http::response([
                'message' => 'Invalid Token ' . self::TEST_API_KEY,
            ], 401),
        ]);

        Sanctum::actingAs($user);

        $res = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/airtime', [
                'transaction_pin' => '1234',
                'network' => 'MTN',
                'phone' => '08031234567',
                'amount' => 200,
            ]);

        $res->assertStatus(502);
        $this->assertStringNotContainsString(self::TEST_API_KEY, (string) $res->getContent());

        $wallet->refresh();
        $this->assertSame(100000, $wallet->available_balance_kobo);
    }

    public function test_requery_by_original_reference_settles_pending_order_and_duplicate_idempotency_key_does_not_resubmit(): void
    {
        $this->activateDataSnap();
        $this->seedDataSnapProducts();
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(100000);

        Http::fake([
            'https://datasnap.ng/api/data/*' => Http::response([
                'transaction_status' => 2,
                'message' => 'Processing',
            ], 200),
            'https://datasnap.ng/api/requery/*' => Http::response([
                'transaction_status' => 0,
                'message' => 'Delivered successfully',
            ], 200),
        ]);

        Sanctum::actingAs($user);
        $idemKey = (string) Str::uuid();

        $first = $this->withHeaders(['Idempotency-Key' => $idemKey])
            ->postJson('/api/v1/vtu/orders/data', [
                'transaction_pin' => '1234',
                'product_code' => 'MTN-1GB-DS',
                'network' => 'MTN',
                'phone' => '08031234567',
            ]);

        $first->assertStatus(202);
        $orderRef = (string) $first->json('data.order.reference');

        // Duplicate client submission with the same Idempotency-Key must NOT hit DataSnap again.
        $duplicate = $this->withHeaders(['Idempotency-Key' => $idemKey])
            ->postJson('/api/v1/vtu/orders/data', [
                'transaction_pin' => '1234',
                'product_code' => 'MTN-1GB-DS',
                'network' => 'MTN',
                'phone' => '08031234567',
            ]);

        $duplicate->assertStatus(202)
            ->assertJsonPath('data.order.reference', $orderRef);

        Http::assertSentCount(1);

        // Requery using DANMUSA's original order reference settles the order.
        /** @var VtuPurchaseService $service */
        $service = $this->app->make(VtuPurchaseService::class);
        $reconciled = $service->reconcileOrder($orderRef);

        $this->assertSame(VtuProviderInterface::OUTCOME_SUCCESS, $reconciled['outcome']);
        $this->assertSame(VtuOrder::STATUS_SUCCESSFUL, $reconciled['order']->status);

        Http::assertSent(function (Request $request) use ($orderRef): bool {
            return $request->method() === 'GET'
                && str_starts_with($request->url(), 'https://datasnap.ng/api/requery/')
                && ($request['ref'] ?? null) === $orderRef;
        });

        $wallet->refresh();
        $this->assertSame(100000 - 35000, $wallet->available_balance_kobo);
    }

    public function test_inconclusive_requery_responses_keep_order_pending_wallet_unchanged_and_never_resubmit_purchase(): void
    {
        $this->activateDataSnap();
        $this->seedDataSnapProducts();
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(100000);

        Http::fake([
            'https://datasnap.ng/api/data/*' => Http::response([
                'transaction_status' => 2,
                'message' => 'Processing',
            ], 200),
            'https://datasnap.ng/api/requery/*' => Http::sequence()
                ->push(['message' => 'Not found'], 404)
                ->push(['message' => 'Unprocessable entity'], 422)
                ->push(['message' => 'Too many requests'], 429)
                ->push(['message' => 'Bad gateway'], 502)
                ->push(['transaction_status' => 2, 'message' => 'Still processing'], 200)
                ->push(['transaction_status' => 5, 'message' => 'Queued upstream'], 200)
                ->whenEmpty(fn () => throw new ConnectionException('Requery timed out')),
        ]);

        Sanctum::actingAs($user);

        $res = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/data', [
                'transaction_pin' => '1234',
                'product_code' => 'MTN-1GB-DS',
                'network' => 'MTN',
                'phone' => '08031234567',
            ]);

        $res->assertStatus(202);
        $orderRef = (string) $res->json('data.order.reference');

        $wallet->refresh();
        $expectedBalanceKobo = 100000 - 35000;
        $this->assertSame($expectedBalanceKobo, $wallet->available_balance_kobo);

        /** @var VtuPurchaseService $service */
        $service = $this->app->make(VtuPurchaseService::class);

        // 7 inconclusive requeries: 404, 422, 429, 502, status 2, status 5, ConnectionException.
        for ($i = 0; $i < 7; $i++) {
            $reconciled = $service->reconcileOrder($orderRef);

            $this->assertSame(VtuProviderInterface::OUTCOME_PENDING, $reconciled['outcome']);
            $this->assertFalse($reconciled['refunded']);
            $this->assertNull($reconciled['reversal_reference']);
            $this->assertSame(VtuOrder::STATUS_PENDING, $reconciled['order']->status);

            $wallet->refresh();
            $this->assertSame($expectedBalanceKobo, $wallet->available_balance_kobo);
            $this->assertSame($expectedBalanceKobo, $wallet->ledger_balance_kobo);
            $this->assertSame(0, $wallet->locked_balance_kobo);
        }

        $this->assertSame(0, WalletTransaction::query()->where('user_id', $user->id)->where('direction', 'credit')->count());
        $this->assertSame(1, WalletTransaction::query()->where('user_id', $user->id)->where('direction', 'debit')->count());

        // Original purchase was sent exactly once; all 7 reconciliations only hit /api/requery/.
        $dataCalls = 0;
        $requeryCalls = 0;
        Http::assertSent(function (Request $request) use (&$dataCalls, &$requeryCalls): bool {
            if ($request->url() === 'https://datasnap.ng/api/data/') {
                $dataCalls++;
            } elseif (str_starts_with($request->url(), 'https://datasnap.ng/api/requery/')) {
                $requeryCalls++;
            }

            return true;
        });

        $this->assertSame(1, $dataCalls);
        // 6 recorded HTTP responses (404, 422, 429, 502, status 2, status 5); the 7th threw ConnectionException.
        $this->assertSame(6, $requeryCalls);
        Http::assertNotSent(fn (Request $request): bool => $request->url() === 'https://datasnap.ng/api/airtime/');
    }

    public function test_textual_success_status_and_order_show_auto_reconciliation(): void
    {
        $this->activateDataSnap();
        $this->seedDataSnapProducts();
        ['user' => $user] = $this->createUserWithWallet(500000);

        Http::fake([
            'https://datasnap.ng/api/airtime/*' => Http::sequence()
                ->push(['status' => 'success', 'message' => 'Airtime sent'], 200)
                ->push(['transaction_status' => 2, 'message' => 'Processing'], 200),
            'https://datasnap.ng/api/requery/*' => Http::response([
                'transaction_status' => 0,
                'message' => 'Completed',
            ], 200),
        ]);

        Sanctum::actingAs($user);

        // 1. Textual `status: success` without `transaction_status` resolves immediately as Successful.
        $first = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/airtime', [
                'transaction_pin' => '1234',
                'network' => 'MTN',
                'phone' => '08146557980',
                'amount' => 100,
            ]);

        $first->assertStatus(201)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_SUCCESSFUL);

        // 2. Pending order is automatically reconciled when fetched via GET /api/v1/vtu/orders/{ref}.
        $second = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/airtime', [
                'transaction_pin' => '1234',
                'network' => 'MTN',
                'phone' => '08146557980',
                'amount' => 100,
            ]);

        $second->assertStatus(202)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_PENDING);

        $pendingRef = (string) $second->json('data.order.reference');

        $this->getJson("/api/v1/vtu/orders/{$pendingRef}")
            ->assertOk()
            ->assertJsonPath('data.status', VtuOrder::STATUS_SUCCESSFUL);
    }

    public function test_wrapped_json_200_resolves_and_non_json_200_logs_sanitized_preview(): void
    {
        $this->activateDataSnap();
        $this->seedDataSnapProducts();
        ['user' => $user] = $this->createUserWithWallet(500000);

        \Illuminate\Support\Facades\Log::spy();

        Http::fake([
            'https://datasnap.ng/api/data/*' => Http::sequence()
                ->push("Warning: Undefined variable \$x in /api/data/index.php\n{\"transaction_status\":0,\"message\":\"Data sent\"}", 200, ['Content-Type' => 'text/html'])
                ->push('<html><body>Service Error for Token ' . self::TEST_API_KEY . '</body></html>', 200, ['Content-Type' => 'text/html']),
        ]);

        Sanctum::actingAs($user);

        // 1. Wrapped JSON with leading PHP notice recovers cleanly and marks Successful.
        $wrapped = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/data', [
                'transaction_pin' => '1234',
                'product_code' => 'MTN-1GB-DS',
                'network' => 'MTN',
                'phone' => '08031234567',
            ]);

        $wrapped->assertStatus(201)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_SUCCESSFUL);

        // 2. Truly non-JSON 200 stays Pending and logs a sanitized body_preview without leaking the API key.
        $nonJson = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/data', [
                'transaction_pin' => '1234',
                'product_code' => 'MTN-1GB-DS',
                'network' => 'MTN',
                'phone' => '08031234567',
            ]);

        $nonJson->assertStatus(202)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_PENDING);

        \Illuminate\Support\Facades\Log::shouldHaveReceived('warning')
            ->once()
            ->withArgs(function (string $message, array $context): bool {
                return $message === 'DataSnap returned a non-JSON 2xx payload; keeping pending.'
                    && ($context['operation'] ?? null) === 'data'
                    && ($context['http_status'] ?? null) === 200
                    && isset($context['body_preview'])
                    && ! str_contains((string) $context['body_preview'], self::TEST_API_KEY);
            });
    }
}
