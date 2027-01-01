<?php

namespace Tests\Feature;

use App\Contracts\Integrations\PaymentGatewayInterface;
use App\Models\Deposit;
use App\Models\Payment;
use App\Models\User;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\Payments\PaystackService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use LogicException;
use Tests\TestCase;

class PaystackVerificationAndWebhookTest extends TestCase
{
    use RefreshDatabase;

    private const WEBHOOK_ENDPOINT = '/api/webhooks/paystack';
    private const FAKE_SECRET = 'sk_test_phase4_secret_never_leak';
    private const FAKE_WEBHOOK_SECRET = 'whsec_test_phase4_signing_key';

    protected function setUp(): void
    {
        parent::setUp();

        // Hard safety guard: never touch live danmusa_data_sub.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.paystack', [
            'base_url' => 'https://api.paystack.co',
            'public_key' => 'pk_test_phase4',
            'secret_key' => self::FAKE_SECRET,
            'webhook_secret' => self::FAKE_WEBHOOK_SECRET,
            'callback_url' => 'https://swiftpaydatasub.com.ng/wallet/callback',
            'currency' => 'NGN',
            'timeout' => 10,
            'min_deposit_ngn' => 500,
            'max_deposit_ngn' => 2000000,
            'init_rate_limit_per_minute' => 10,
            'verify_rate_limit_per_minute' => 20,
        ]);
    }

    /**
     * @return array{user: User, wallet: Wallet, deposit: Deposit, payment: Payment}
     */
    private function createPendingPaymentFixtures(array $overrides = []): array
    {
        $suffix = Str::lower(Str::random(8));
        $depositRef = $overrides['deposit_reference'] ?? ('DMS-DEP-20261213-' . strtoupper($suffix));
        $paymentRef = $overrides['payment_reference'] ?? ('DMS-PAY-20261213-' . strtoupper($suffix));
        $amountKobo = $overrides['amount_kobo'] ?? 50000;

        $user = User::create([
            'full_name' => $overrides['full_name'] ?? 'Phase 4 User',
            'email' => $overrides['email'] ?? "phase4-{$suffix}@danmusa.test",
            'phone' => $overrides['phone'] ?? ('080' . random_int(10000000, 99999999)),
            'password' => 'TestPass123!',
            'role' => 'customer',
            'status' => $overrides['user_status'] ?? 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => $overrides['available_balance_kobo'] ?? 0,
            'ledger_balance_kobo' => $overrides['ledger_balance_kobo'] ?? 0,
            'locked_balance_kobo' => $overrides['locked_balance_kobo'] ?? 0,
            'status' => $overrides['wallet_status'] ?? 'active',
        ]);

        $deposit = Deposit::create([
            'reference' => $depositRef,
            'idempotency_key' => 'idem-' . $suffix,
            'user_id' => $user->id,
            'wallet_id' => $wallet->id,
            'amount_kobo' => $amountKobo,
            'fee_kobo' => 0,
            'net_amount_kobo' => $amountKobo,
            'channel' => Deposit::CHANNEL_PAYSTACK,
            'status' => Deposit::STATUS_PENDING,
            'gateway_reference' => $paymentRef,
        ]);

        $payment = Payment::create([
            'reference' => $paymentRef,
            'user_id' => $user->id,
            'deposit_id' => $deposit->id,
            'gateway' => Payment::GATEWAY_PAYSTACK,
            'access_code' => 'acc_' . $suffix,
            'authorization_url' => 'https://checkout.paystack.com/' . $suffix,
            'amount_kobo' => $amountKobo,
            'currency' => 'NGN',
            'status' => Payment::STATUS_INITIALIZED,
        ]);

        return compact('user', 'wallet', 'deposit', 'payment');
    }

    private function signWebhook(string $rawBody, string $secret = self::FAKE_WEBHOOK_SECRET): string
    {
        return hash_hmac('sha512', $rawBody, $secret);
    }

    private function postRawWebhook(string $rawBody, ?string $signature): TestResponse
    {
        $server = [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_ACCEPT' => 'application/json',
        ];
        if ($signature !== null) {
            $server['HTTP_X_PAYSTACK_SIGNATURE'] = $signature;
        }

        return $this->call('POST', self::WEBHOOK_ENDPOINT, [], [], [], $server, $rawBody);
    }

    private function fakePaystackVerify(string $reference, array $dataOverrides = [], int $httpStatus = 200): void
    {
        $data = array_merge([
            'reference' => $reference,
            'status' => 'success',
            'amount' => 50000,
            'currency' => 'NGN',
            'channel' => 'card',
            'gateway_response' => 'Successful',
            'paid_at' => '2026-12-13T14:55:00.000Z',
            'customer' => [
                'email' => 'phase4@danmusa.test',
            ],
        ], $dataOverrides);

        Http::fake([
            'https://api.paystack.co/transaction/verify/' . rawurlencode($reference) => Http::response([
                'status' => true,
                'message' => 'Verification successful',
                'data' => $data,
            ], $httpStatus),
        ]);
    }

    public function test_unauthenticated_verification_returns_401(): void
    {
        Http::fake();
        $fixtures = $this->createPendingPaymentFixtures();
        $ref = $fixtures['payment']->reference;

        $this->getJson("/api/v1/payments/paystack/verify/{$ref}")
            ->assertStatus(401)
            ->assertJson(['message' => 'Unauthenticated.']);

        $this->get("/api/v1/payments/paystack/verify/{$ref}")
            ->assertStatus(401)
            ->assertJson(['message' => 'Unauthenticated.']);

        Http::assertNothingSent();
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_successful_authenticated_verification_and_repeated_verification_is_idempotent(): void
    {
        $fixtures = $this->createPendingPaymentFixtures(['amount_kobo' => 50000]);
        $ref = $fixtures['payment']->reference;
        $this->fakePaystackVerify($ref, ['amount' => 50000, 'channel' => 'bank_transfer']);

        Sanctum::actingAs($fixtures['user']);

        // Pass tampered amount and user_id query parameters to prove frontend params are never trusted.
        $first = $this->getJson("/api/v1/payments/paystack/verify/{$ref}?amount=99999999&user_id=00000000-0000-0000-0000-000000000099");

        $first->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => [
                    'settled' => true,
                    'already_settled' => false,
                    'payment_reference' => $ref,
                    'deposit_reference' => $fixtures['deposit']->reference,
                    'transaction_reference' => $ref,
                    'gateway' => 'paystack',
                    'payment_status' => Payment::STATUS_SUCCESS,
                    'deposit_status' => Deposit::STATUS_APPROVED,
                    'amount_kobo' => 50000,
                    'fee_kobo' => 0,
                    'net_amount_kobo' => 50000,
                    'currency' => 'NGN',
                    'channel' => 'bank_transfer',
                    'wallet' => [
                        'currency' => 'NGN',
                        'available_balance_kobo' => 50000,
                        'ledger_balance_kobo' => 50000,
                        'locked_balance_kobo' => 0,
                        'status' => 'active',
                    ],
                ],
            ]);

        // Ensure secrets and raw gateway payload are never exposed.
        $body = (string) $first->getContent();
        $this->assertStringNotContainsString(self::FAKE_SECRET, $body);
        $this->assertStringNotContainsString(self::FAKE_WEBHOOK_SECRET, $body);
        $this->assertArrayNotHasKey('gateway_payload', $first->json('data'));

        // Repeated verification must never double-credit or hit Paystack again.
        $second = $this->getJson("/api/v1/payments/paystack/verify/{$ref}");
        $second->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => [
                    'settled' => false,
                    'already_settled' => true,
                    'wallet' => [
                        'available_balance_kobo' => 50000,
                        'ledger_balance_kobo' => 50000,
                    ],
                ],
            ]);

        Http::assertSentCount(1);
        $this->assertSame(50000, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(1, WalletTransaction::count());
    }

    public function test_cross_user_verification_is_rejected_with_403_without_calling_paystack(): void
    {
        Http::fake();
        $owner = $this->createPendingPaymentFixtures(['amount_kobo' => 50000]);
        $other = $this->createPendingPaymentFixtures(['amount_kobo' => 25000]);

        Sanctum::actingAs($other['user']);

        $this->getJson("/api/v1/payments/paystack/verify/{$owner['payment']->reference}")
            ->assertStatus(403)
            ->assertJson([
                'success' => false,
                'reason' => 'ownership_mismatch',
            ]);

        Http::assertNothingSent();
        $this->assertSame(0, $owner['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(Payment::STATUS_INITIALIZED, $owner['payment']->fresh()->status);
        $this->assertSame(Deposit::STATUS_PENDING, $owner['deposit']->fresh()->status);
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_verification_endpoint_enforces_rate_limiting(): void
    {
        config()->set('services.paystack.verify_rate_limit_per_minute', 2);
        $fixtures = $this->createPendingPaymentFixtures(['amount_kobo' => 50000]);
        $ref = $fixtures['payment']->reference;
        $this->fakePaystackVerify($ref, ['amount' => 50000]);

        RateLimiter::clear('paystack-verify|' . $fixtures['user']->id);
        Sanctum::actingAs($fixtures['user']);

        $this->getJson("/api/v1/payments/paystack/verify/{$ref}")->assertStatus(200);
        $this->getJson("/api/v1/payments/paystack/verify/{$ref}")->assertStatus(200);
        $this->getJson("/api/v1/payments/paystack/verify/{$ref}")->assertStatus(429);
    }

    public function test_webhook_rejects_missing_invalid_and_tampered_signatures(): void
    {
        Http::fake();
        $fixtures = $this->createPendingPaymentFixtures(['amount_kobo' => 50000]);
        $rawBody = json_encode([
            'event' => 'charge.success',
            'data' => [
                'reference' => $fixtures['payment']->reference,
                'amount' => 50000,
                'status' => 'success',
            ],
        ], JSON_THROW_ON_ERROR);

        // Missing signature
        $this->postRawWebhook($rawBody, null)
            ->assertStatus(401)
            ->assertJson(['success' => false]);

        // Invalid signature
        $this->postRawWebhook($rawBody, 'deadbeefinvalid')
            ->assertStatus(401)
            ->assertJson(['success' => false]);

        // Valid signature for original body, but raw body altered by one byte
        $sig = $this->signWebhook($rawBody);
        $this->postRawWebhook($rawBody . ' ', $sig)
            ->assertStatus(401)
            ->assertJson(['success' => false]);

        Http::assertNothingSent();
        $this->assertSame(0, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_valid_webhook_ignores_irrelevant_events_safely(): void
    {
        Http::fake();
        $rawBody = json_encode([
            'event' => 'transfer.success',
            'data' => ['reference' => 'TRF-123'],
        ], JSON_THROW_ON_ERROR);

        $this->postRawWebhook($rawBody, $this->signWebhook($rawBody))
            ->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => [
                    'event' => 'transfer.success',
                    'processed' => false,
                ],
            ]);

        Http::assertNothingSent();
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_valid_webhook_settles_wallet_via_server_side_verification(): void
    {
        $fixtures = $this->createPendingPaymentFixtures(['amount_kobo' => 100000]);
        $ref = $fixtures['payment']->reference;
        $this->fakePaystackVerify($ref, ['amount' => 100000, 'channel' => 'card']);

        // Even if webhook payload contains inflated amount, backend settles strictly from Paystack verify + stored record.
        $rawBody = json_encode([
            'event' => 'charge.success',
            'data' => [
                'reference' => $ref,
                'amount' => 99999999,
                'status' => 'success',
            ],
        ], JSON_THROW_ON_ERROR);

        $response = $this->postRawWebhook($rawBody, $this->signWebhook($rawBody));

        $response->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => [
                    'processed' => true,
                    'settled' => true,
                    'already_settled' => false,
                    'reference' => $ref,
                    'payment_status' => Payment::STATUS_SUCCESS,
                    'deposit_status' => Deposit::STATUS_APPROVED,
                ],
            ]);

        $this->assertStringNotContainsString(self::FAKE_SECRET, (string) $response->getContent());
        $this->assertStringNotContainsString(self::FAKE_WEBHOOK_SECRET, (string) $response->getContent());

        $wallet = $fixtures['wallet']->fresh();
        $this->assertSame(100000, $wallet->available_balance_kobo);
        $this->assertSame(100000, $wallet->ledger_balance_kobo);
        $this->assertSame(0, $wallet->locked_balance_kobo);
        $this->assertSame(1, WalletTransaction::count());
        Http::assertSentCount(1);
    }

    public function test_duplicate_webhook_delivery_is_idempotent_and_never_double_credits(): void
    {
        $fixtures = $this->createPendingPaymentFixtures(['amount_kobo' => 60000]);
        $ref = $fixtures['payment']->reference;
        $this->fakePaystackVerify($ref, ['amount' => 60000]);

        $rawBody = json_encode([
            'event' => 'charge.success',
            'data' => ['reference' => $ref],
        ], JSON_THROW_ON_ERROR);
        $sig = $this->signWebhook($rawBody);

        $this->postRawWebhook($rawBody, $sig)
            ->assertStatus(200)
            ->assertJson(['data' => ['settled' => true, 'already_settled' => false]]);

        $this->postRawWebhook($rawBody, $sig)
            ->assertStatus(200)
            ->assertJson(['data' => ['settled' => false, 'already_settled' => true]]);

        Http::assertSentCount(1);
        $this->assertSame(60000, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(1, WalletTransaction::count());
    }

    public function test_webhook_with_forged_success_payload_but_failed_paystack_verification_is_rejected(): void
    {
        $fixtures = $this->createPendingPaymentFixtures(['amount_kobo' => 50000]);
        $ref = $fixtures['payment']->reference;

        // Server-side Paystack verify reports failed despite signed webhook claiming charge.success.
        $this->fakePaystackVerify($ref, ['amount' => 50000, 'status' => 'failed']);

        $rawBody = json_encode([
            'event' => 'charge.success',
            'data' => [
                'reference' => $ref,
                'status' => 'success',
                'amount' => 50000,
            ],
        ], JSON_THROW_ON_ERROR);

        $this->postRawWebhook($rawBody, $this->signWebhook($rawBody))
            ->assertStatus(422)
            ->assertJson([
                'success' => false,
                'reason' => 'gateway_status_not_success',
            ]);

        $this->assertSame(0, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(Payment::STATUS_INITIALIZED, $fixtures['payment']->fresh()->status);
        $this->assertSame(Deposit::STATUS_PENDING, $fixtures['deposit']->fresh()->status);
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_unknown_payment_reference_is_handled_safely_on_verify_and_webhook(): void
    {
        Http::fake();
        $fixtures = $this->createPendingPaymentFixtures();
        Sanctum::actingAs($fixtures['user']);

        $unknownRef = 'DMS-PAY-UNKNOWN-999999';

        // Authenticated verify endpoint returns 404.
        $this->getJson("/api/v1/payments/paystack/verify/{$unknownRef}")
            ->assertStatus(404)
            ->assertJson([
                'success' => false,
                'reason' => 'payment_not_found',
            ]);

        // Signed webhook acknowledges cleanly without crediting or hitting Paystack.
        $rawBody = json_encode([
            'event' => 'charge.success',
            'data' => ['reference' => $unknownRef],
        ], JSON_THROW_ON_ERROR);

        $this->postRawWebhook($rawBody, $this->signWebhook($rawBody))
            ->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => [
                    'processed' => false,
                    'settled' => false,
                    'reason' => 'payment_not_found',
                ],
            ]);

        Http::assertNothingSent();
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_paystack_api_failure_and_retry_recovery_for_webhook_and_verify(): void
    {
        // Case 1: Webhook transient Paystack 500 -> returns 503 for retry -> recovers on next webhook retry.
        $webhookFixtures = $this->createPendingPaymentFixtures(['amount_kobo' => 80000]);
        $webhookRef = $webhookFixtures['payment']->reference;

        // Case 2: Authenticated verify transient Paystack 500 -> returns 502 -> recovers on retry.
        $verifyFixtures = $this->createPendingPaymentFixtures(['amount_kobo' => 90000]);
        $verifyRef = $verifyFixtures['payment']->reference;

        $webhookAttempts = 0;
        $verifyAttempts = 0;

        Http::fake([
            'https://api.paystack.co/transaction/verify/' . rawurlencode($webhookRef) => function () use (&$webhookAttempts, $webhookRef) {
                $webhookAttempts++;
                if ($webhookAttempts === 1) {
                    return Http::response(['status' => false, 'message' => 'Upstream timeout'], 500);
                }

                return Http::response([
                    'status' => true,
                    'message' => 'Verification successful',
                    'data' => [
                        'reference' => $webhookRef,
                        'status' => 'success',
                        'amount' => 80000,
                        'currency' => 'NGN',
                        'channel' => 'card',
                        'paid_at' => '2026-12-13T15:00:00.000Z',
                    ],
                ], 200);
            },
            'https://api.paystack.co/transaction/verify/' . rawurlencode($verifyRef) => function () use (&$verifyAttempts, $verifyRef) {
                $verifyAttempts++;
                if ($verifyAttempts === 1) {
                    return Http::response(['status' => false, 'message' => 'Temporary failure'], 500);
                }

                return Http::response([
                    'status' => true,
                    'message' => 'Verification successful',
                    'data' => [
                        'reference' => $verifyRef,
                        'status' => 'success',
                        'amount' => 90000,
                        'currency' => 'NGN',
                        'channel' => 'bank_transfer',
                        'paid_at' => '2026-12-13T15:01:00.000Z',
                    ],
                ], 200);
            },
        ]);

        $rawBody = json_encode([
            'event' => 'charge.success',
            'data' => ['reference' => $webhookRef],
        ], JSON_THROW_ON_ERROR);
        $sig = $this->signWebhook($rawBody);

        // First webhook delivery fails transiently -> 503, no state mutated.
        $this->postRawWebhook($rawBody, $sig)->assertStatus(503)->assertJson(['success' => false]);
        $this->assertSame(0, $webhookFixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(Payment::STATUS_INITIALIZED, $webhookFixtures['payment']->fresh()->status);
        $this->assertSame(Deposit::STATUS_PENDING, $webhookFixtures['deposit']->fresh()->status);

        // Webhook retry succeeds once Paystack recovers.
        $this->postRawWebhook($rawBody, $sig)
            ->assertStatus(200)
            ->assertJson(['success' => true, 'data' => ['settled' => true, 'already_settled' => false]]);
        $this->assertSame(80000, $webhookFixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(Payment::STATUS_SUCCESS, $webhookFixtures['payment']->fresh()->status);

        // Authenticated verify temporary error -> 502, no state mutated, then recovers on retry.
        Sanctum::actingAs($verifyFixtures['user']);
        $this->getJson("/api/v1/payments/paystack/verify/{$verifyRef}")->assertStatus(502)->assertJson(['success' => false]);
        $this->assertSame(0, $verifyFixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(Payment::STATUS_INITIALIZED, $verifyFixtures['payment']->fresh()->status);

        $this->getJson("/api/v1/payments/paystack/verify/{$verifyRef}")
            ->assertStatus(200)
            ->assertJson(['success' => true, 'data' => ['settled' => true, 'already_settled' => false]]);
        $this->assertSame(90000, $verifyFixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(2, WalletTransaction::count());
    }

    public function test_verification_and_webhook_interleaving_credits_wallet_only_once(): void
    {
        $fixtures = $this->createPendingPaymentFixtures(['amount_kobo' => 75000]);
        $ref = $fixtures['payment']->reference;

        $verifiedPayload = [
            'reference' => $ref,
            'status' => 'success',
            'amount_kobo' => 75000,
            'currency' => 'NGN',
            'channel' => 'card',
            'gateway_response' => 'Successful',
            'paid_at' => '2026-12-13T15:05:00.000Z',
            'customer_email' => $fixtures['user']->email,
            'raw' => ['status' => true, 'data' => ['reference' => $ref, 'amount' => 75000]],
        ];

        $rawWebhookBody = json_encode([
            'event' => 'charge.success',
            'data' => ['reference' => $ref],
        ], JSON_THROW_ON_ERROR);
        $webhookSignature = $this->signWebhook($rawWebhookBody);

        $baselineTxLevel = DB::transactionLevel();
        $webhookDispatched = false;
        $webhookResponseHolder = new \stdClass();
        $testCase = $this;
        $realPaystack = new PaystackService();

        // Bind a gateway stub where the first verify call simulates a concurrent Paystack webhook
        // arriving and settling before the verify endpoint's HTTP call returns.
        $this->app->instance(PaymentGatewayInterface::class, new class(
            $verifiedPayload,
            $rawWebhookBody,
            $webhookSignature,
            $baselineTxLevel,
            $webhookDispatched,
            $webhookResponseHolder,
            $testCase,
            $realPaystack,
        ) implements PaymentGatewayInterface {
            public function __construct(
                private readonly array $payload,
                private readonly string $rawWebhookBody,
                private readonly string $webhookSignature,
                private readonly int $baselineTxLevel,
                private bool &$webhookDispatched,
                private readonly \stdClass $webhookResponseHolder,
                private readonly PaystackVerificationAndWebhookTest $testCase,
                private readonly PaystackService $realPaystack,
            ) {}

            public function gatewayName(): string
            {
                return Payment::GATEWAY_PAYSTACK;
            }

            public function initializeTransaction(
                string $email,
                int $amountKobo,
                string $reference,
                array $metadata = [],
                ?string $callbackUrl = null,
            ): array {
                throw new LogicException('Not used in this test.');
            }

            public function verifyTransaction(string $reference): array
            {
                // Prove no DB transaction lock is held while calling Paystack externally.
                if (DB::transactionLevel() !== $this->baselineTxLevel) {
                    throw new LogicException('DB transaction must not be open during external Paystack verification.');
                }

                if (! $this->webhookDispatched) {
                    $this->webhookDispatched = true;
                    $this->webhookResponseHolder->response = $this->testCase->call(
                        'POST',
                        '/api/webhooks/paystack',
                        [],
                        [],
                        [],
                        [
                            'CONTENT_TYPE' => 'application/json',
                            'HTTP_ACCEPT' => 'application/json',
                            'HTTP_X_PAYSTACK_SIGNATURE' => $this->webhookSignature,
                        ],
                        $this->rawWebhookBody,
                    );
                }

                return $this->payload;
            }

            public function isValidWebhookSignature(string $rawPayload, ?string $signature): bool
            {
                return $this->realPaystack->isValidWebhookSignature($rawPayload, $signature);
            }
        });

        Sanctum::actingAs($fixtures['user']);
        $verifyResponse = $this->getJson("/api/v1/payments/paystack/verify/{$ref}");

        // Webhook won the race and settled once; verify call returned idempotent already_settled.
        $webhookResponseHolder->response
            ->assertStatus(200)
            ->assertJson(['success' => true, 'data' => ['settled' => true, 'already_settled' => false]]);

        $verifyResponse
            ->assertStatus(200)
            ->assertJson(['success' => true, 'data' => ['settled' => false, 'already_settled' => true]]);

        $wallet = $fixtures['wallet']->fresh();
        $this->assertSame(75000, $wallet->available_balance_kobo);
        $this->assertSame(75000, $wallet->ledger_balance_kobo);
        $this->assertSame(0, $wallet->locked_balance_kobo);
        $this->assertSame(1, WalletTransaction::count());
    }
}
