<?php

namespace Tests\Feature;

use App\Models\Deposit;
use App\Models\IdempotencyKey;
use App\Models\Payment;
use App\Models\User;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\WalletLedgerService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PaystackDepositInitializationTest extends TestCase
{
    use RefreshDatabase;

    private const ENDPOINT = '/api/v1/wallet/fund/paystack/initialize';
    private const FAKE_SECRET = 'sk_test_never_leak_this_secret_key';

    protected function setUp(): void
    {
        parent::setUp();

        // Hard safety guard: never touch live danmusa_data_sub.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.paystack', [
            'base_url' => 'https://api.paystack.co',
            'public_key' => 'pk_test_isolated_init',
            'secret_key' => self::FAKE_SECRET,
            'webhook_secret' => 'whsec_test_isolated_init',
            'callback_url' => 'https://swiftpaydatasub.com.ng/wallet/callback',
            'currency' => 'NGN',
            'timeout' => 10,
            'min_deposit_ngn' => 200,
            'max_deposit_ngn' => 2000000,
            'init_rate_limit_per_minute' => 10,
        ]);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(array $overrides = []): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => $overrides['full_name'] ?? 'Isolated Init User',
            'email' => $overrides['email'] ?? "init-{$suffix}@danmusa.test",
            'phone' => $overrides['phone'] ?? ('080' . random_int(10000000, 99999999)),
            'password' => 'TestPass123!',
            'role' => 'customer',
            'status' => $overrides['user_status'] ?? 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => $overrides['wallet_currency'] ?? 'NGN',
            'available_balance_kobo' => $overrides['available_balance_kobo'] ?? 0,
            'ledger_balance_kobo' => $overrides['ledger_balance_kobo'] ?? 0,
            'locked_balance_kobo' => $overrides['locked_balance_kobo'] ?? 0,
            'status' => $overrides['wallet_status'] ?? 'active',
        ]);

        return compact('user', 'wallet');
    }

    private function fakePaystackInitializeSuccess(): void
    {
        Http::fake([
            'https://api.paystack.co/transaction/initialize' => function (HttpClientRequest $request) {
                $reference = (string) $request['reference'];

                return Http::response([
                    'status' => true,
                    'message' => 'Authorization URL created',
                    'data' => [
                        'authorization_url' => 'https://checkout.paystack.com/' . strtolower($reference),
                        'access_code' => 'acc_' . substr(md5($reference), 0, 12),
                        'reference' => $reference,
                    ],
                ], 200);
            },
        ]);
    }

    public function test_unauthenticated_request_returns_401_without_calling_paystack(): void
    {
        Http::fake();

        $resJson = $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-unauth-1',
        ]);
        $resJson->assertStatus(401)->assertJson(['message' => 'Unauthenticated.']);

        // Also verify without Accept: application/json header
        $resNoAccept = $this->post(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-unauth-2',
        ]);
        $resNoAccept->assertStatus(401)->assertJson(['message' => 'Unauthenticated.']);

        Http::assertNothingSent();
        $this->assertSame(0, Deposit::count());
        $this->assertSame(0, Payment::count());
        $this->assertSame(0, IdempotencyKey::count());
    }

    public function test_missing_or_malformed_idempotency_key_is_rejected_with_400(): void
    {
        Http::fake();
        $fixtures = $this->createUserWithWallet();
        Sanctum::actingAs($fixtures['user']);

        $this->postJson(self::ENDPOINT, ['amount' => 5000])
            ->assertStatus(400)
            ->assertJson(['success' => false]);

        $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'invalid key with spaces',
        ])->assertStatus(400)->assertJson(['success' => false]);

        $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => str_repeat('a', 129),
        ])->assertStatus(400)->assertJson(['success' => false]);

        Http::assertNothingSent();
        $this->assertSame(0, Deposit::count());
        $this->assertSame(0, Payment::count());
    }

    public function test_successful_initialization_creates_pending_records_and_never_credits_wallet(): void
    {
        $this->fakePaystackInitializeSuccess();
        $fixtures = $this->createUserWithWallet();
        Sanctum::actingAs($fixtures['user']);

        $response = $this->postJson(self::ENDPOINT, ['amount' => 500.29], [
            'Idempotency-Key' => 'idem-init-success-1',
        ]);

        $response->assertStatus(201)
            ->assertJson([
                'success' => true,
                'data' => [
                    'gateway' => 'paystack',
                    'amount_kobo' => 50029,
                    'fee_kobo' => 0,
                    'net_amount_kobo' => 50029,
                    'currency' => 'NGN',
                    'status' => Deposit::STATUS_PENDING,
                ],
            ]);

        // Secret key must never leak in response payload.
        $this->assertStringNotContainsString(self::FAKE_SECRET, (string) $response->getContent());

        $data = $response->json('data');
        $this->assertStringStartsWith('DMS-DEP-', $data['deposit_reference']);
        $this->assertStringStartsWith('DMS-PAY-', $data['payment_reference']);
        $this->assertNotSame($data['deposit_reference'], $data['payment_reference']);
        $this->assertSame($data['payment_reference'], $data['gateway_reference']);
        $this->assertNotEmpty($data['authorization_url']);
        $this->assertNotEmpty($data['access_code']);

        // Verify persisted Deposit & Payment rows.
        $this->assertSame(1, Deposit::count());
        $this->assertSame(1, Payment::count());
        $this->assertSame(1, IdempotencyKey::count());

        $deposit = Deposit::firstOrFail();
        $this->assertSame($fixtures['user']->id, $deposit->user_id);
        $this->assertSame($fixtures['wallet']->id, $deposit->wallet_id);
        $this->assertSame(50029, $deposit->amount_kobo);
        $this->assertSame(0, $deposit->fee_kobo);
        $this->assertSame(50029, $deposit->net_amount_kobo);
        $this->assertSame(Deposit::CHANNEL_PAYSTACK, $deposit->channel);
        $this->assertSame(Deposit::STATUS_PENDING, $deposit->status);
        $this->assertSame('idem-init-success-1', $deposit->idempotency_key);
        $this->assertSame($data['payment_reference'], $deposit->gateway_reference);
        $this->assertNull($deposit->verified_at);

        $payment = Payment::firstOrFail();
        $this->assertSame($deposit->id, $payment->deposit_id);
        $this->assertSame($fixtures['user']->id, $payment->user_id);
        $this->assertSame($data['payment_reference'], $payment->reference);
        $this->assertSame(Payment::GATEWAY_PAYSTACK, $payment->gateway);
        $this->assertSame($data['authorization_url'], $payment->authorization_url);
        $this->assertSame($data['access_code'], $payment->access_code);
        $this->assertSame(50029, $payment->amount_kobo);
        $this->assertSame('NGN', $payment->currency);
        $this->assertSame(Payment::STATUS_INITIALIZED, $payment->status);
        $this->assertNull($payment->paid_at);

        // Wallet must NOT be credited during initialization!
        $wallet = $fixtures['wallet']->fresh();
        $this->assertSame(0, $wallet->available_balance_kobo);
        $this->assertSame(0, $wallet->ledger_balance_kobo);
        $this->assertSame(0, $wallet->locked_balance_kobo);
        $this->assertSame(0, WalletTransaction::count());

        // Verify exact kobo amount & Bearer token sent to Paystack.
        Http::assertSent(function (HttpClientRequest $req) use ($fixtures, $data): bool {
            return $req->url() === 'https://api.paystack.co/transaction/initialize'
                && $req->hasHeader('Authorization', 'Bearer ' . self::FAKE_SECRET)
                && $req['email'] === $fixtures['user']->email
                && $req['amount'] === 50029
                && $req['reference'] === $data['payment_reference']
                && $req['currency'] === 'NGN';
        });

        // Confirm Phase 3 records settle seamlessly via Phase 2 WalletLedgerService.
        $settled = $this->app->make(WalletLedgerService::class)->settleVerifiedPaystackDeposit(
            $payment->reference,
            [
                'reference' => $payment->reference,
                'status' => 'success',
                'amount_kobo' => 50029,
                'currency' => 'NGN',
                'channel' => 'card',
                'paid_at' => '2026-12-13T14:50:00.000Z',
            ],
            $fixtures['user']->id,
        );
        $this->assertTrue($settled['settled']);
        $this->assertSame(50029, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(1, WalletTransaction::count());
    }

    public function test_identical_duplicate_retry_replays_original_response_without_calling_paystack_again(): void
    {
        $this->fakePaystackInitializeSuccess();
        $fixtures = $this->createUserWithWallet();
        Sanctum::actingAs($fixtures['user']);

        $first = $this->postJson(self::ENDPOINT, ['amount' => 10000], [
            'Idempotency-Key' => 'idem-retry-1',
        ]);
        $first->assertStatus(201);

        $second = $this->postJson(self::ENDPOINT, ['amount' => 10000], [
            'Idempotency-Key' => 'idem-retry-1',
        ]);
        $second->assertStatus(201)
            ->assertHeader('Idempotency-Replayed', 'true')
            ->assertExactJson($first->json());

        Http::assertSentCount(1);
        $this->assertSame(1, Deposit::count());
        $this->assertSame(1, Payment::count());
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_reusing_idempotency_key_with_different_payload_is_rejected_with_409(): void
    {
        $this->fakePaystackInitializeSuccess();
        $fixtures = $this->createUserWithWallet();
        Sanctum::actingAs($fixtures['user']);

        $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-conflict-1',
        ])->assertStatus(201);

        $conflict = $this->postJson(self::ENDPOINT, ['amount' => 7500], [
            'Idempotency-Key' => 'idem-conflict-1',
        ]);
        $conflict->assertStatus(409)
            ->assertJson(['success' => false]);

        Http::assertSentCount(1);
        $this->assertSame(1, Deposit::count());
        $this->assertSame(1, Payment::count());
    }

    public function test_idempotency_keys_are_scoped_per_authenticated_user(): void
    {
        $this->fakePaystackInitializeSuccess();
        $userA = $this->createUserWithWallet();
        $userB = $this->createUserWithWallet();

        Sanctum::actingAs($userA['user']);
        $resA = $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-shared-across-users',
        ]);
        $resA->assertStatus(201);

        Sanctum::actingAs($userB['user']);
        $resB = $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-shared-across-users',
        ]);
        $resB->assertStatus(201);

        $this->assertNotSame($resA->json('data.payment_reference'), $resB->json('data.payment_reference'));
        $this->assertSame(2, Deposit::count());
        $this->assertSame(2, Payment::count());
        Http::assertSentCount(2);
    }

    public function test_invalid_amounts_are_rejected_without_calling_paystack_or_leaving_idempotency_rows(): void
    {
        Http::fake();
        $fixtures = $this->createUserWithWallet();
        Sanctum::actingAs($fixtures['user']);

        $invalidPayloads = [
            [],
            ['amount' => null],
            ['amount' => 0],
            ['amount' => -500],
            ['amount' => 199],
            ['amount' => 199.99],
            ['amount' => 2000000.01],
            ['amount' => 2000001],
            ['amount' => 500.123],
            ['amount' => 'abc'],
            ['amount' => true],
        ];

        foreach ($invalidPayloads as $index => $payload) {
            // Raise rate limit in loop so all 11 invalid cases test validation directly.
            config()->set('services.paystack.init_rate_limit_per_minute', 50);

            $this->postJson(self::ENDPOINT, $payload, [
                'Idempotency-Key' => 'idem-invalid-' . $index,
            ])->assertStatus(422);
        }

        Http::assertNothingSent();
        $this->assertSame(0, Deposit::count());
        $this->assertSame(0, Payment::count());
        $this->assertSame(0, IdempotencyKey::count());
    }

    public function test_suspended_user_and_frozen_wallet_are_rejected_with_403(): void
    {
        Http::fake();

        $suspended = $this->createUserWithWallet(['user_status' => 'Suspended']);
        Sanctum::actingAs($suspended['user']);
        $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-suspended-1',
        ])->assertStatus(403)->assertJson(['success' => false, 'reason' => 'user_not_eligible']);

        $frozen = $this->createUserWithWallet(['wallet_status' => 'frozen']);
        Sanctum::actingAs($frozen['user']);
        $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-frozen-1',
        ])->assertStatus(403)->assertJson(['success' => false, 'reason' => 'wallet_not_active']);

        Http::assertNothingSent();
        $this->assertSame(0, Deposit::count());
        $this->assertSame(0, Payment::count());
        $this->assertSame(0, IdempotencyKey::count());
    }

    public function test_paystack_failure_leaves_no_orphaned_pending_records_and_allows_clean_retry(): void
    {
        $fixtures = $this->createUserWithWallet();
        Sanctum::actingAs($fixtures['user']);

        $attempt = 0;
        Http::fake([
            'https://api.paystack.co/transaction/initialize' => function (HttpClientRequest $request) use (&$attempt) {
                $attempt++;
                if ($attempt === 1) {
                    return Http::response([
                        'status' => false,
                        'message' => 'Gateway error',
                    ], 500);
                }

                $reference = (string) $request['reference'];

                return Http::response([
                    'status' => true,
                    'message' => 'Authorization URL created',
                    'data' => [
                        'authorization_url' => 'https://checkout.paystack.com/' . strtolower($reference),
                        'access_code' => 'acc_' . substr(md5($reference), 0, 12),
                        'reference' => $reference,
                    ],
                ], 200);
            },
        ]);

        // 1. Upstream Paystack HTTP 500 error.
        $failed = $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-paystack-fail-1',
        ]);
        $failed->assertStatus(502)
            ->assertJson(['success' => false]);
        $this->assertStringNotContainsString(self::FAKE_SECRET, (string) $failed->getContent());

        // Zero orphaned pending deposits/payments and zero stuck idempotency rows.
        $this->assertSame(0, Deposit::count());
        $this->assertSame(0, Payment::count());
        $this->assertSame(0, IdempotencyKey::count());
        $this->assertSame(0, WalletTransaction::count());
        $this->assertSame(0, $fixtures['wallet']->fresh()->available_balance_kobo);

        // 2. Retry with the same Idempotency-Key after Paystack recovers succeeds cleanly.
        $recovered = $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-paystack-fail-1',
        ]);
        $recovered->assertStatus(201)->assertJson(['success' => true]);
        $this->assertSame(1, Deposit::count());
        $this->assertSame(1, Payment::count());
        $this->assertSame(1, IdempotencyKey::count());
        $this->assertSame(2, $attempt);
    }

    public function test_rate_limiting_throttles_excessive_initialization_requests(): void
    {
        config()->set('services.paystack.init_rate_limit_per_minute', 2);
        $this->fakePaystackInitializeSuccess();

        $fixtures = $this->createUserWithWallet();
        RateLimiter::clear('paystack-init|' . $fixtures['user']->id);
        Sanctum::actingAs($fixtures['user']);

        $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-rate-1',
        ])->assertStatus(201);

        $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-rate-2',
        ])->assertStatus(201);

        $this->postJson(self::ENDPOINT, ['amount' => 5000], [
            'Idempotency-Key' => 'idem-rate-3',
        ])->assertStatus(429);

        Http::assertSentCount(2);
        $this->assertSame(2, Deposit::count());
    }

    public function test_minimum_deposit_200_ngn_validation_boundaries(): void
    {
        config()->set('services.paystack.init_rate_limit_per_minute', 20);
        $this->fakePaystackInitializeSuccess();

        $fixtures = $this->createUserWithWallet();
        RateLimiter::clear('paystack-init|' . $fixtures['user']->id);
        Sanctum::actingAs($fixtures['user']);

        foreach ([100, 199] as $rejectedAmount) {
            $this->postJson(self::ENDPOINT, ['amount' => $rejectedAmount], [
                'Idempotency-Key' => 'idem-min-rej-' . $rejectedAmount,
            ])
                ->assertStatus(422)
                ->assertJsonValidationErrors(['amount']);
        }

        Http::assertNothingSent();

        foreach ([200, 300, 500, 1000] as $acceptedAmount) {
            $this->postJson(self::ENDPOINT, ['amount' => $acceptedAmount], [
                'Idempotency-Key' => 'idem-min-ok-' . $acceptedAmount,
            ])
                ->assertStatus(201)
                ->assertJson(['success' => true]);
        }

        Http::assertSentCount(4);
        $this->assertSame(4, Deposit::count());
    }
}
