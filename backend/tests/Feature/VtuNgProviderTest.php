<?php

namespace Tests\Feature;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\VtuProviderException;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\Vtu\NullVtuProvider;
use App\Services\Vtu\VtuNgProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class VtuNgProviderTest extends TestCase
{
    use RefreshDatabase;

    private const SANDBOX_API_KEY = 'vtu_sk_test_sandbox_secret_987654321';

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();
    }

    private function activateSandboxVtuNg(): void
    {
        config()->set('services.vtu.driver', 'vtu_ng');
        config()->set('services.vtu_ng', [
            'environment' => 'sandbox',
            'base_url' => 'https://sandbox.vtu.ng/v1',
            'api_key' => self::SANDBOX_API_KEY,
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
            'full_name' => 'VTU.ng Test User',
            'email' => "vtung-{$suffix}@danmusa.test",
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

    private function seedProducts(): array
    {
        $airtime = VtuProduct::create([
            'code' => 'MTN-AIRTIME-VTUNG',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'MTN',
            'name' => 'MTN Airtime',
            'customer_price_kobo' => 0,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        $data = VtuProduct::create([
            'code' => 'MTN-1GB-350',
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider_code' => 'mtn-1gb-350',
            'name' => 'MTN 1.0GB - 30 Days',
            'allowance_label' => '1GB',
            'validity_days' => 30,
            'customer_price_kobo' => 35000,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        return compact('airtime', 'data');
    }

    public function test_null_provider_remains_default_and_vtu_ng_validates_credentials_https_and_environment(): void
    {
        $driver = config('services.vtu.driver');
        $this->assertTrue($driver === null || $driver === 'null');
        $this->assertInstanceOf(NullVtuProvider::class, $this->app->make(VtuProviderInterface::class));

        // 1. Missing API key fails closed without HTTP.
        $missingKey = new VtuNgProvider([
            'environment' => 'sandbox',
            'base_url' => 'https://sandbox.vtu.ng/v1',
            'api_key' => '',
            'timeout' => 25,
        ]);
        try {
            $missingKey->purchaseAirtime('MTN', '08012345678', 100000, 'DMS-AIR-1');
            $this->fail('Expected VtuProviderException for missing API key.');
        } catch (VtuProviderException $e) {
            $this->assertFalse($e->isUncertain);
            $this->assertSame(503, $e->httpStatus);
        }

        // 2. Non-HTTPS base URL fails closed.
        $insecureUrl = new VtuNgProvider([
            'environment' => 'sandbox',
            'base_url' => 'http://sandbox.vtu.ng/v1',
            'api_key' => self::SANDBOX_API_KEY,
            'timeout' => 25,
        ]);
        try {
            $insecureUrl->purchaseAirtime('MTN', '08012345678', 100000, 'DMS-AIR-2');
            $this->fail('Expected VtuProviderException for non-HTTPS URL.');
        } catch (VtuProviderException $e) {
            $this->assertFalse($e->isUncertain);
            $this->assertSame(503, $e->httpStatus);
        }

        // 3. Sandbox credentials cannot be paired with live endpoint.
        $sandboxKeyOnLive = new VtuNgProvider([
            'environment' => 'production',
            'base_url' => 'https://api.vtu.ng/v1',
            'api_key' => 'vtu_sk_test_sandbox_123',
            'timeout' => 25,
        ]);
        try {
            $sandboxKeyOnLive->purchaseAirtime('MTN', '08012345678', 100000, 'DMS-AIR-3');
            $this->fail('Expected VtuProviderException for sandbox key on live endpoint.');
        } catch (VtuProviderException $e) {
            $this->assertFalse($e->isUncertain);
            $this->assertSame(503, $e->httpStatus);
        }

        // 4. Live credentials cannot be paired with sandbox environment.
        $liveKeyOnSandbox = new VtuNgProvider([
            'environment' => 'sandbox',
            'base_url' => 'https://sandbox.vtu.ng/v1',
            'api_key' => 'vtu_sk_live_prod_123',
            'timeout' => 25,
        ]);
        try {
            $liveKeyOnSandbox->purchaseAirtime('MTN', '08012345678', 100000, 'DMS-AIR-4');
            $this->fail('Expected VtuProviderException for live key in sandbox.');
        } catch (VtuProviderException $e) {
            $this->assertFalse($e->isUncertain);
            $this->assertSame(503, $e->httpStatus);
        }

        // 5. Production environment cannot target sandbox URL.
        $prodWithSandboxUrl = new VtuNgProvider([
            'environment' => 'production',
            'base_url' => 'https://sandbox.vtu.ng/v1',
            'api_key' => 'vtu_sk_live_prod_123',
            'timeout' => 25,
        ]);
        try {
            $prodWithSandboxUrl->purchaseAirtime('MTN', '08012345678', 100000, 'DMS-AIR-5');
            $this->fail('Expected VtuProviderException for production env with sandbox URL.');
        } catch (VtuProviderException $e) {
            $this->assertFalse($e->isUncertain);
            $this->assertSame(503, $e->httpStatus);
        }

        // Balance enquiry returns unsupported/null rather than guessing an undocumented endpoint.
        $provider = new VtuNgProvider();
        $this->assertFalse($provider->supportsBalanceEnquiry());
        $this->assertNull($provider->getBalance());
    }

    public function test_kobo_to_ngn_conversion_uses_exact_integer_or_bcmath_math(): void
    {
        $this->assertSame(1000, VtuNgProvider::koboToNgnMajor(100000));
        $this->assertSame(50, VtuNgProvider::koboToNgnMajor(5000));
        $this->assertSame('350.50', VtuNgProvider::koboToNgnMajor(35050));
        $this->assertSame('19.99', VtuNgProvider::koboToNgnMajor(1999));
        $this->assertSame(35000, VtuNgProvider::ngnMajorToKobo('350.00'));
        $this->assertSame(1999, VtuNgProvider::ngnMajorToKobo('19.99'));
    }

    public function test_successful_airtime_data_catalog_and_processing_responses_via_sanctum_endpoints(): void
    {
        $this->activateSandboxVtuNg();
        $this->seedProducts();

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(500000);
        Sanctum::actingAs($user);

        Http::fake([
            'https://sandbox.vtu.ng/v1/bills/airtime' => Http::response([
                'message' => 'Your airtime purchase was completed.',
                'transaction' => [
                    'id' => '550e8400-e29b-41d4-a716-446655440010',
                    'reference' => 'BILL202612130001',
                    'status' => ['value' => 'completed', 'is_final' => true],
                    'amount' => ['raw' => 1000.0, 'currency' => 'NGN'],
                ],
            ], 201),
            'https://sandbox.vtu.ng/v1/bills/data' => Http::response([
                'message' => 'Your data purchase is being processed.',
                'transaction' => [
                    'id' => '550e8400-e29b-41d4-a716-446655440011',
                    'reference' => 'BILL202612130002',
                    'status' => ['value' => 'processing', 'is_final' => false],
                    'amount' => ['raw' => 350.0, 'currency' => 'NGN'],
                ],
            ], 201),
            'https://sandbox.vtu.ng/v1/bills/data-plans?network=mtn' => Http::response([
                'status' => 'success',
                'data' => [
                    [
                        'variation_code' => 'mtn-1gb-350',
                        'name' => 'MTN 1.0GB - 30 Days',
                        'amount' => '350.00',
                        'fixed_price' => true,
                    ],
                ],
            ], 200),
        ]);

        // 1. Successful airtime purchase (NGN 1000 -> 100000 kobo).
        $airtimeRes = $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08012345678',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'vtung-air-1']);

        $airtimeRes->assertStatus(201)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_SUCCESSFUL)
            ->assertJsonPath('data.wallet.available_balance_kobo', 400000);

        // 2. Data purchase returning "processing" remains Pending (no auto-refund!).
        $dataRes = $this->postJson('/api/v1/vtu/orders/data', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08012345678',
            'product_code' => 'MTN-1GB-350',
        ], ['Idempotency-Key' => 'vtung-dat-1']);

        $dataRes->assertStatus(202)
            ->assertJsonPath('data.refunded', false)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_PENDING)
            ->assertJsonPath('data.order.reconciliation_required', true)
            ->assertJsonPath('data.wallet.available_balance_kobo', 365000);

        // 3. Catalog retrieval via VtuNgProvider::fetchDataPlans.
        /** @var VtuNgProvider $provider */
        $provider = $this->app->make(VtuProviderInterface::class);
        $plans = $provider->fetchDataPlans('MTN');
        $this->assertCount(1, $plans);
        $this->assertSame('mtn-1gb-350', $plans[0]['variation_code']);
        $this->assertSame(35000, $plans[0]['amount_kobo']);

        // Verify exact request headers, UUID v4 Idempotency-Key, and payloads sent to VTU.ng.
        Http::assertSent(function (Request $req): bool {
            if (! str_ends_with($req->url(), '/bills/airtime')) {
                return false;
            }

            $idem = $req->header('Idempotency-Key')[0] ?? '';

            return $req->hasHeader('Authorization', 'Bearer ' . self::SANDBOX_API_KEY)
                && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i', $idem) === 1
                && $req->data() === [
                    'network' => 'mtn',
                    'phone' => '08012345678',
                    'amount' => 1000,
                ];
        });

        Http::assertSent(function (Request $req): bool {
            if (! str_ends_with($req->url(), '/bills/data')) {
                return false;
            }

            return $req->data() === [
                'network' => 'mtn',
                'phone' => '08012345678',
                'variation_code' => 'mtn-1gb-350',
                'ported' => false,
            ];
        });

        // Verify persisted provider_idempotency_key matches UUID v4 on the order metadata.
        $order = VtuOrder::where('reference', $dataRes->json('data.order.reference'))->firstOrFail();
        $this->assertMatchesRegularExpression(
            '/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i',
            (string) ($order->metadata['provider_idempotency_key'] ?? ''),
        );
    }

    public function test_confirmed_failure_malformed_response_timeout_rate_limit_and_sandbox_404_reconciliation(): void
    {
        $this->activateSandboxVtuNg();
        $this->seedProducts();

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(500000);
        Sanctum::actingAs($user);

        // Sequence: 1=confirmed fail, 2=malformed 2xx, 3=timeout, 4=rate limit 429; plus sandbox 404 lookup.
        Http::fake([
            'https://sandbox.vtu.ng/v1/bills/airtime' => Http::sequence()
                ->push([
                    'message' => 'Airtime transaction failed.',
                    'transaction' => [
                        'reference' => 'BILL-FAIL-1',
                        'status' => ['value' => 'failed', 'is_final' => true],
                    ],
                ], 200)
                ->push(['unexpected' => 'garbage'], 200)
                ->pushFailedConnection('cURL error 28: Operation timed out')
                ->push(['message' => 'Too many requests.'], 429, ['Retry-After' => '30']),
            'https://sandbox.vtu.ng/v1/transactions/*' => Http::response(['message' => 'Transaction not found'], 404),
        ]);

        // 1. Confirmed failure -> atomic refund.
        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08012345678',
            'amount' => 500,
        ], ['Idempotency-Key' => 'vtung-fail-1'])
            ->assertStatus(502)
            ->assertJsonPath('data.refunded', true)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_REVERSED)
            ->assertJsonPath('data.wallet.available_balance_kobo', 500000);

        // 2. Malformed 2xx response -> stays Pending/uncertain (no auto-refund).
        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08012345678',
            'amount' => 500,
        ], ['Idempotency-Key' => 'vtung-malformed-1'])
            ->assertStatus(202)
            ->assertJsonPath('data.refunded', false)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_PENDING)
            ->assertJsonPath('data.wallet.available_balance_kobo', 450000);

        // 3. Network timeout -> stays Pending/uncertain (no auto-refund).
        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08012345678',
            'amount' => 500,
        ], ['Idempotency-Key' => 'vtung-timeout-1'])
            ->assertStatus(202)
            ->assertJsonPath('data.refunded', false)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_PENDING)
            ->assertJsonPath('data.wallet.available_balance_kobo', 400000);

        // 4. Rate-limit 429 with Retry-After -> stays Pending/uncertain (no unsafe retry, no auto-refund).
        $rateLimitedRes = $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08012345678',
            'amount' => 500,
        ], ['Idempotency-Key' => 'vtung-429-1']);

        $rateLimitedRes->assertStatus(202)
            ->assertJsonPath('data.refunded', false)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_PENDING)
            ->assertJsonPath('data.wallet.available_balance_kobo', 350000);

        // 5. Sandbox lookup 404 on GET /transactions/{idempotency-key}?type=bill_payment preserves pending order.
        $pendingRef = $rateLimitedRes->json('data.order.reference');
        $pendingOrder = VtuOrder::where('reference', $pendingRef)->firstOrFail();
        $persistedKey = (string) ($pendingOrder->metadata['provider_idempotency_key'] ?? '');
        $this->assertNotSame('', $persistedKey);

        $recon = $this->app->make(\App\Services\Vtu\VtuPurchaseService::class)->reconcileOrder($pendingRef);
        $this->assertSame(VtuProviderInterface::OUTCOME_PENDING, $recon['outcome']);
        $this->assertFalse($recon['refunded']);
        $this->assertSame(VtuOrder::STATUS_PENDING, $recon['order']->status);
        $this->assertSame(350000, $wallet->fresh()->available_balance_kobo);

        Http::assertSent(function (Request $req) use ($persistedKey): bool {
            return $req->method() === 'GET'
                && $req->url() === "https://sandbox.vtu.ng/v1/transactions/{$persistedKey}?type=bill_payment";
        });
    }

    public function test_idempotency_key_reuse_duplicate_prevention_and_credential_sanitization(): void
    {
        $this->activateSandboxVtuNg();
        $this->seedProducts();

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(500000);
        Sanctum::actingAs($user);

        $capturedKeys = [];
        $callIndex = 0;
        Http::fake(function (Request $req) use (&$capturedKeys, &$callIndex) {
            $callIndex++;
            $capturedKeys[] = $req->header('Idempotency-Key')[0] ?? null;

            if ($callIndex === 4) {
                return Http::response([
                    'message' => 'Invalid Bearer ' . self::SANDBOX_API_KEY . ' rejected.',
                ], 401);
            }

            return Http::response([
                'message' => 'Processing',
                'transaction' => [
                    'reference' => 'BILL-IDEM-1',
                    'status' => ['value' => 'processing', 'is_final' => false],
                ],
            ], 201);
        });

        /** @var VtuNgProvider $provider */
        $provider = $this->app->make(VtuProviderInterface::class);
        $provider->purchaseAirtime('MTN', '08012345678', 50000, 'DMS-AIR-RETRY-1');
        $provider->purchaseAirtime('MTN', '08012345678', 50000, 'DMS-AIR-RETRY-1');

        $this->assertCount(2, $capturedKeys);
        $this->assertNotNull($capturedKeys[0]);
        $this->assertSame($capturedKeys[0], $capturedKeys[1], 'Provider Idempotency-Key must remain stable across retries of the same order.');

        // 2. Duplicate customer purchase prevention via DANMUSA Idempotency-Key.
        $payload = [
            'network' => 'MTN',
            'phone' => '08012345678',
            'amount' => 1000,
            'transaction_pin' => '1234',
        ];
        $this->postJson('/api/v1/vtu/orders/airtime', $payload, ['Idempotency-Key' => 'cust-dup-1'])->assertStatus(202);
        $this->postJson('/api/v1/vtu/orders/airtime', $payload, ['Idempotency-Key' => 'cust-dup-1'])
            ->assertStatus(202)
            ->assertHeader('Idempotency-Replayed', 'true');

        $this->assertSame(1, VtuOrder::count());
        $this->assertSame(1, WalletTransaction::count());
        $this->assertSame(400000, $wallet->fresh()->available_balance_kobo);

        // 3. Credential sanitization: 401/403 echoing API key must never leak into logs or exceptions.
        $logs = [];
        Log::listen(function (MessageLogged $event) use (&$logs): void {
            $logs[] = $event->message . ' ' . json_encode($event->context);
        });

        try {
            $provider->purchaseAirtime('MTN', '08012345678', 50000, 'DMS-AIR-AUTH-FAIL');
            $this->fail('Expected VtuProviderException on HTTP 401.');
        } catch (VtuProviderException $e) {
            $this->assertFalse($e->isUncertain);
            $this->assertSame(401, $e->httpStatus);
            $this->assertStringNotContainsString(self::SANDBOX_API_KEY, $e->getMessage());
        }

        $this->assertStringNotContainsString(self::SANDBOX_API_KEY, implode("\n", $logs));
    }

    public function test_provider_key_persisted_before_http_timeout_reconciliation_and_live_vs_sandbox_404(): void
    {
        $this->seedProducts();
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet(500000);
        Sanctum::actingAs($user);

        // Activate live VTU.ng environment for live reconciliation & live 404 verification.
        config()->set('services.vtu.driver', 'vtu_ng');
        config()->set('services.vtu_ng', [
            'environment' => 'production',
            'base_url' => 'https://api.vtu.ng/v1',
            'api_key' => 'vtu_sk_live_mock_only_987654321',
            'timeout' => 25,
        ]);
        $this->app->forgetInstance(VtuProviderInterface::class);

        $persistedKeyBeforeHttp = null;
        $sentPostKeys = [];
        $lookupUrls = [];
        $txGetSeq = 0;

        Http::fake(function (Request $req) use (&$persistedKeyBeforeHttp, &$sentPostKeys, &$lookupUrls, &$txGetSeq) {
            if ($req->method() === 'POST' && str_ends_with($req->url(), '/bills/airtime')) {
                $sentKey = $req->header('Idempotency-Key')[0] ?? null;
                $sentPostKeys[] = $sentKey;

                // Assert provider_idempotency_key was ALREADY persisted in vtu_orders BEFORE external HTTP call!
                $orderInDb = VtuOrder::query()->latest('created_at')->first();
                if ($orderInDb !== null) {
                    $persistedKeyBeforeHttp = $orderInDb->metadata['provider_idempotency_key'] ?? null;
                }

                // First 2 POSTs time out ambiguously.
                if (count($sentPostKeys) <= 2) {
                    throw new \Illuminate\Http\Client\ConnectionException('cURL error 28: Timeout');
                }

                return Http::response([
                    'message' => 'Your airtime purchase was completed.',
                    'transaction' => [
                        'reference' => 'BILL-LIVE-RETRY-OK',
                        'status' => ['value' => 'completed', 'is_final' => true],
                    ],
                ], 201);
            }

            if ($req->method() === 'GET' && str_contains($req->url(), '/transactions/')) {
                $lookupUrls[] = $req->url();
                $txGetSeq++;

                // Lookup #1 -> Live successful reconciliation (returns BILL-LIVE-RECON-1).
                if ($txGetSeq === 1) {
                    return Http::response([
                        'message' => 'Transaction fetched.',
                        'transaction' => [
                            'reference' => 'BILL-LIVE-RECON-1',
                            'status' => ['value' => 'completed', 'is_final' => true],
                        ],
                    ], 200);
                }

                // Lookup #2 -> Live 404 (transaction was never created).
                return Http::response(['message' => 'Transaction not found'], 404);
            }

            return Http::response(['message' => 'Unexpected URL'], 500);
        });

        // 1. Order A: Timeout -> single debit, Pending, key persisted BEFORE HTTP call.
        $resA = $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08012345678',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'live-timeout-A'])
            ->assertStatus(202)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_PENDING)
            ->assertJsonPath('data.wallet.available_balance_kobo', 400000);

        $refA = $resA->json('data.order.reference');
        $orderA = VtuOrder::where('reference', $refA)->firstOrFail();
        $keyA = (string) ($orderA->metadata['provider_idempotency_key'] ?? '');

        $this->assertNotSame('', $keyA);
        $this->assertSame($keyA, $persistedKeyBeforeHttp, 'provider_idempotency_key must be persisted before HTTP call.');
        $this->assertSame($keyA, $sentPostKeys[0]);
        $this->assertNull($orderA->provider_reference);

        // Customer retry with same Idempotency-Key must NOT debit a second time or make a duplicate POST.
        $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08012345678',
            'amount' => 1000,
        ], ['Idempotency-Key' => 'live-timeout-A'])
            ->assertStatus(202)
            ->assertHeader('Idempotency-Replayed', 'true');
        $this->assertCount(1, $sentPostKeys);
        $this->assertSame(400000, $wallet->fresh()->available_balance_kobo);

        // Reconcile Order A -> GET /transactions/{keyA}?type=bill_payment -> Live success!
        $vtuService = $this->app->make(\App\Services\Vtu\VtuPurchaseService::class);
        $reconA = $vtuService->reconcileOrder($refA);

        $this->assertSame(VtuProviderInterface::OUTCOME_SUCCESS, $reconA['outcome']);
        $this->assertSame(VtuOrder::STATUS_SUCCESSFUL, $reconA['order']->status);
        $this->assertSame('BILL-LIVE-RECON-1', $reconA['order']->provider_reference);
        $this->assertSame($keyA, $reconA['order']->metadata['provider_idempotency_key']);
        $this->assertSame("https://api.vtu.ng/v1/transactions/{$keyA}?type=bill_payment", $lookupUrls[0]);
        $this->assertSame(400000, $wallet->fresh()->available_balance_kobo);

        // 2. Order B: Timeout -> Live 404 lookup -> Confirmed not created (Reversed + refunded), same-key retry safe.
        $resB = $this->postJson('/api/v1/vtu/orders/airtime', [
            'transaction_pin' => '1234',
            'network' => 'MTN',
            'phone' => '08012345678',
            'amount' => 500,
        ], ['Idempotency-Key' => 'live-404-B'])
            ->assertStatus(202)
            ->assertJsonPath('data.wallet.available_balance_kobo', 350000);

        $refB = $resB->json('data.order.reference');
        $orderB = VtuOrder::where('reference', $refB)->firstOrFail();
        $keyB = (string) ($orderB->metadata['provider_idempotency_key'] ?? '');

        $reconB = $vtuService->reconcileOrder($refB);
        $this->assertSame(VtuProviderInterface::OUTCOME_FAILED, $reconB['outcome']);
        $this->assertTrue($reconB['refunded']);
        $this->assertSame(VtuOrder::STATUS_REVERSED, $reconB['order']->status);
        $this->assertSame("https://api.vtu.ng/v1/transactions/{$keyB}?type=bill_payment", $lookupUrls[1]);
        $this->assertSame(400000, $wallet->fresh()->available_balance_kobo);

        // Retrying provider purchase with the SAME persisted keyB sends identical Idempotency-Key (never a replacement).
        /** @var VtuNgProvider $liveProvider */
        $liveProvider = $this->app->make(VtuProviderInterface::class);
        $retryOutcome = $liveProvider->purchaseAirtime('MTN', '08012345678', 50000, $refB, [
            'provider_idempotency_key' => $keyB,
        ]);
        $this->assertSame('success', $retryOutcome['status']);
        $this->assertSame($keyB, $sentPostKeys[2]);
    }
}
