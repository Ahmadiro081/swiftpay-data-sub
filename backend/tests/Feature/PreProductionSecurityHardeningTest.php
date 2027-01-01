<?php

namespace Tests\Feature;

use App\Contracts\Integrations\EducationPinProviderInterface;
use App\Contracts\Integrations\ElectricityProviderInterface;
use App\Models\Deposit;
use App\Models\EducationPinProduct;
use App\Models\EducationPinProvider;
use App\Models\ElectricityProvider;
use App\Models\IdempotencyKey;
use App\Models\Payment;
use App\Models\User;
use App\Models\Wallet;
use App\Services\Education\MockEducationPinProvider;
use App\Services\Electricity\MockElectricityProvider;
use App\Services\Operations\FinancialReconciliationService;
use App\Services\WalletLedgerService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PreProductionSecurityHardeningTest extends TestCase
{
    use RefreshDatabase;

    private MockEducationPinProvider $mockEdu;
    private MockElectricityProvider $mockElec;

    protected function setUp(): void
    {
        parent::setUp();

        // Hard safety guard: strictly isolated SQLite :memory:, zero live calls.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        $this->mockEdu = new MockEducationPinProvider();
        $this->mockElec = new MockElectricityProvider();
        $this->app->instance(EducationPinProviderInterface::class, $this->mockEdu);
        $this->app->instance(ElectricityProviderInterface::class, $this->mockElec);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(array $overrides = []): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => $overrides['full_name'] ?? 'Hardening Test User',
            'email' => $overrides['email'] ?? "harden-{$suffix}@danmusa.test",
            'phone' => $overrides['phone'] ?? ('080' . random_int(10000000, 99999999)),
            'password' => $overrides['password'] ?? 'Str0ngPass!23',
            'transaction_pin_hash' => bcrypt('1234'),
            'role' => 'customer',
            'status' => $overrides['user_status'] ?? 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $available = $overrides['available_balance_kobo'] ?? 5000000;
        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => $available,
            'ledger_balance_kobo' => $available,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        return compact('user', 'wallet');
    }

    public function test_idempotency_cache_and_purchase_responses_never_store_plaintext_pins_or_tokens(): void
    {
        $waec = EducationPinProvider::create([
            'code' => EducationPinProvider::CODE_WAEC,
            'name' => 'WAEC',
            'short_name' => 'WAEC',
            'service_fee_kobo' => 5000,
            'active' => true,
        ]);
        EducationPinProduct::create([
            'education_pin_provider_id' => $waec->id,
            'code' => 'WAEC-HARDEN',
            'name' => 'WAEC Checker',
            'requires_profile_code' => false,
            'min_quantity' => 1,
            'max_quantity' => 5,
            'price_kobo' => 380000,
            'active' => true,
        ]);

        ElectricityProvider::create([
            'code' => 'KEDCO',
            'name' => 'Kano Electric',
            'short_name' => 'KEDCO',
            'supports_prepaid' => true,
            'supports_postpaid' => true,
            'min_amount_kobo' => 100000,
            'max_amount_kobo' => 50000000,
            'service_fee_kobo' => 10000,
            'active' => true,
        ]);

        $secretPin = '1122-3344-5566';
        $secretToken = '9900-8877-6655-4433-2211';

        $this->mockEdu->usingPurchaseHandler(fn (): array => [
            'status' => 'success',
            'provider_reference' => 'EDU-HRD-1',
            'pins' => [['pin' => $secretPin, 'serial_number' => 'WAECSN112233']],
            'message' => 'OK',
        ]);
        $this->mockElec->usingVendHandler(fn (): array => [
            'status' => 'success',
            'provider_reference' => 'ELC-HRD-1',
            'token' => $secretToken,
            'units' => '15.0 kWh',
            'message' => 'OK',
        ]);

        ['user' => $owner] = $this->createUserWithWallet();
        ['user' => $otherUser] = $this->createUserWithWallet();

        Sanctum::actingAs($owner);

        // 1. Education PIN purchase: response & idempotency_keys.response_body NEVER contain PIN.
        $eduPost = $this->postJson('/api/v1/education/orders', [
            'provider_code' => 'WAEC',
            'product_code' => 'WAEC-HARDEN',
            'transaction_pin' => '1234',
        ], ['Idempotency-Key' => 'hrd-edu-1'])->assertStatus(201);

        $this->assertStringNotContainsString($secretPin, $eduPost->getContent());
        $eduRef = $eduPost->json('data.order.reference');

        // Replay returns cached response without PIN; other user cannot hijack key (scoped by user_id).
        $this->postJson('/api/v1/education/orders', [
            'provider_code' => 'WAEC',
            'product_code' => 'WAEC-HARDEN',
            'transaction_pin' => '1234',
        ], ['Idempotency-Key' => 'hrd-edu-1'])
            ->assertStatus(201)
            ->assertHeader('Idempotency-Replayed', 'true')
            ->assertJsonMissingPath('data.order.pins');

        $eduIdemRaw = (string) DB::table('idempotency_keys')->where('idempotency_key', 'hrd-edu-1')->value('response_body');
        $this->assertStringNotContainsString($secretPin, $eduIdemRaw);
        $this->assertStringNotContainsString('WAECSN112233', $eduIdemRaw);

        // Owner retrieves PIN via authenticated order detail; intruder gets 403.
        $this->getJson("/api/v1/education/orders/{$eduRef}")
            ->assertOk()
            ->assertJsonPath('data.pins.0.pin', $secretPin);

        // 2. Electricity prepaid purchase: response, bulk list, raw DB token col & idempotency_keys NEVER contain plaintext token.
        $elecPost = $this->postJson('/api/v1/electricity/orders', [
            'disco_code' => 'KEDCO',
            'meter_number' => '45029811402',
            'meter_type' => 'prepaid',
            'amount' => 2000,
            'transaction_pin' => '1234',
        ], ['Idempotency-Key' => 'hrd-elec-1'])->assertStatus(201);

        $this->assertStringNotContainsString($secretToken, $elecPost->getContent());
        $elecRef = $elecPost->json('data.order.reference');

        $elecIdemRaw = (string) DB::table('idempotency_keys')->where('idempotency_key', 'hrd-elec-1')->value('response_body');
        $this->assertStringNotContainsString($secretToken, $elecIdemRaw);

        // Raw DB columns: plaintext `token` is NULL and `encrypted_token` is encrypted ciphertext.
        $rawElecRow = DB::table('electricity_orders')->where('reference', $elecRef)->first();
        $this->assertNull($rawElecRow->token);
        $this->assertNotNull($rawElecRow->encrypted_token);
        $this->assertStringNotContainsString($secretToken, (string) $rawElecRow->encrypted_token);

        // Bulk list omits token; detail exposes token to owner only.
        $elecList = $this->getJson('/api/v1/electricity/orders')->assertOk();
        $elecList->assertJsonMissingPath('data.data.0.token');
        $this->assertStringNotContainsString($secretToken, $elecList->getContent());

        $this->getJson("/api/v1/electricity/orders/{$elecRef}")
            ->assertOk()
            ->assertJsonPath('data.token', $secretToken);

        // Cross-user access blocked with 403 and zero token/PIN exposure.
        Sanctum::actingAs($otherUser);
        $this->getJson("/api/v1/electricity/orders/{$elecRef}")->assertStatus(403);
        $this->getJson("/api/v1/education/orders/{$eduRef}")->assertStatus(403);
    }

    public function test_authentication_rate_limiting_phone_normalization_password_strength_and_user_resource(): void
    {
        // 1. Weak password rejected.
        $this->postJson('/api/v1/auth/register', [
            'full_name' => 'Weak Pass',
            'email' => 'weak@danmusa.test',
            'phone' => '08031234567',
            'password' => '12345678',
            'password_confirmation' => '12345678',
        ])->assertStatus(422)->assertJsonValidationErrors(['password']);

        // 2. Invalid phone number rejected.
        $this->postJson('/api/v1/auth/register', [
            'full_name' => 'Bad Phone',
            'email' => 'badphone@danmusa.test',
            'phone' => '12345',
            'password' => 'Str0ngPass!23',
            'password_confirmation' => 'Str0ngPass!23',
        ])->assertStatus(422)->assertJsonValidationErrors(['phone']);

        // 3. Phone normalization (+2348031234567 -> 08031234567) and UserResource allowlist.
        $regRes = $this->postJson('/api/v1/auth/register', [
            'full_name' => 'Amina Musa',
            'email' => 'Amina@Danmusa.Test',
            'phone' => '+2348031234567',
            'password' => 'Str0ngPass!23',
            'password_confirmation' => 'Str0ngPass!23',
        ])->assertStatus(201);

        $regUser = $regRes->json('data.user');
        $this->assertSame('08031234567', $regUser['phone']);
        $this->assertSame('amina@danmusa.test', $regUser['email']);
        $this->assertArrayNotHasKey('password', $regUser);
        $this->assertArrayNotHasKey('transaction_pin_hash', $regUser);
        $this->assertArrayNotHasKey('remember_token', $regUser);
        $this->assertArrayHasKey('email_verified', $regUser);

        // 4. Duplicate registration using 08031234567 or 2348031234567 is blocked!
        $this->postJson('/api/v1/auth/register', [
            'full_name' => 'Duplicate Phone',
            'email' => 'dup@danmusa.test',
            'phone' => '2348031234567',
            'password' => 'Str0ngPass!23',
            'password_confirmation' => 'Str0ngPass!23',
        ])->assertStatus(422)->assertJsonValidationErrors(['phone']);

        // 5. Login with +234 format works seamlessly and returns UserResource.
        $loginRes = $this->postJson('/api/v1/auth/login', [
            'identifier' => '+2348031234567',
            'password' => 'Str0ngPass!23',
        ])->assertOk();
        $this->assertSame('08031234567', $loginRes->json('data.user.phone'));

        // 6. Login brute-force throttling (normalized identifier + IP) using a fresh identifier.
        config()->set('services.auth.login_rate_limit_per_minute', 2);

        $this->postJson('/api/v1/auth/login', [
            'identifier' => '08077776666',
            'password' => 'WrongPass1!',
        ])->assertStatus(422);

        $this->postJson('/api/v1/auth/login', [
            'identifier' => '+2348077776666',
            'password' => 'WrongPass2!',
        ])->assertStatus(422);

        $this->postJson('/api/v1/auth/login', [
            'identifier' => '08077776666',
            'password' => 'WrongPass3!',
        ])->assertStatus(429);

        // 7. Registration per-IP throttling (isolated IP 10.10.10.99).
        config()->set('services.auth.register_rate_limit_per_minute', 1);

        $this->withServerVariables(['REMOTE_ADDR' => '10.10.10.99'])->postJson('/api/v1/auth/register', [
            'full_name' => 'Rate User 1',
            'email' => 'rl1@danmusa.test',
            'phone' => '08091112222',
            'password' => 'Str0ngPass!23',
            'password_confirmation' => 'Str0ngPass!23',
        ])->assertStatus(201);

        $this->withServerVariables(['REMOTE_ADDR' => '10.10.10.99'])->postJson('/api/v1/auth/register', [
            'full_name' => 'Rate User 2',
            'email' => 'rl2@danmusa.test',
            'phone' => '08091113333',
            'password' => 'Str0ngPass!23',
            'password_confirmation' => 'Str0ngPass!23',
        ])->assertStatus(429);
    }

    public function test_suspended_account_enforcement_logout_all_and_token_expiration(): void
    {
        ['user' => $user] = $this->createUserWithWallet();

        $token1 = $user->createToken('device-1')->plainTextToken;
        $token2 = $user->createToken('device-2')->plainTextToken;
        $this->assertSame(2, PersonalAccessToken::where('tokenable_id', $user->id)->count());

        // 1. logout-all revokes all active tokens across devices.
        $this->withToken($token1)->postJson('/api/v1/auth/logout-all')->assertOk();
        $this->assertSame(0, PersonalAccessToken::where('tokenable_id', $user->id)->count());

        // Reset auth guard cache between bearer token checks in the same test process.
        $this->app['auth']->forgetGuards();
        $this->withToken($token2)->getJson('/api/v1/auth/me')->assertStatus(401);

        // 2. Bounded Sanctum token expiration enforced (default 1440 min).
        $this->assertSame(1440, config('sanctum.expiration'));
        $freshToken = $user->createToken('expiring-device')->plainTextToken;
        $this->travel(1445)->minutes();
        $this->app['auth']->forgetGuards();
        $this->withToken($freshToken)->getJson('/api/v1/wallet')->assertStatus(401);

        // 3. Suspended user with an already-issued token is blocked across protected routes & tokens revoked.
        $this->travelBack();
        $activeToken = $user->createToken('suspended-test')->plainTextToken;
        $user->update(['status' => 'Suspended']);

        $this->app['auth']->forgetGuards();
        $this->withToken($activeToken)->getJson('/api/v1/wallet')
            ->assertStatus(403)
            ->assertJsonPath('reason', 'user_not_eligible');

        $this->assertSame(0, PersonalAccessToken::where('tokenable_id', $user->id)->count());

        // Logout remains accessible if needed with a valid token, and suspendAndRevokeTokens() revokes tokens.
        $user->update(['status' => 'Active']);
        $tok = $user->createToken('before-suspend')->plainTextToken;
        $user->suspendAndRevokeTokens();
        $this->assertSame('Suspended', $user->fresh()->status);
        $this->assertSame(0, PersonalAccessToken::where('tokenable_id', $user->id)->count());

        // Also verify Sanctum::actingAs suspended user is blocked on meter/smartcard/me/orders.
        Sanctum::actingAs($user->fresh());
        $this->getJson('/api/v1/auth/me')->assertStatus(403)->assertJsonPath('reason', 'user_not_eligible');
        $this->postJson('/api/v1/electricity/meters/validate', [])->assertStatus(403);
        $this->postJson('/api/v1/cable-tv/validate', [])->assertStatus(403);
        $this->getJson('/api/v1/education/orders')->assertStatus(403);
    }

    public function test_cors_security_headers_paystack_sanitization_reconciliation_backoff_and_queue_after_commit(): void
    {
        // 1. Queue database & redis after_commit is true.
        $this->assertTrue(config('queue.connections.database.after_commit'));
        $this->assertTrue(config('queue.connections.redis.after_commit'));

        // 2. CORS config does not use wildcard '*' when CORS_ALLOWED_ORIGINS is empty.
        $corsAllowed = config('cors.allowed_origins');
        $this->assertIsArray($corsAllowed);
        $this->assertNotContains('*', $corsAllowed);

        // 3. Security headers attached to API responses.
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet();
        Sanctum::actingAs($user);

        $res = $this->getJson('/api/v1/wallet')->assertOk();
        $res->assertHeader('X-Content-Type-Options', 'nosniff');
        $res->assertHeader('X-Frame-Options', 'DENY');
        $res->assertHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

        // 4. Paystack gateway_payload sanitization strips authorization codes & customer PII.
        config()->set('services.paystack.secret_key', 'sk_test_mock_key');
        config()->set('services.paystack.base_url', 'https://api.paystack.co');

        $deposit = Deposit::create([
            'reference' => 'DMS-DEP-SAN-1',
            'idempotency_key' => 'idem-san-1',
            'user_id' => $user->id,
            'wallet_id' => $wallet->id,
            'amount_kobo' => 100000,
            'fee_kobo' => 0,
            'net_amount_kobo' => 100000,
            'channel' => 'paystack',
            'status' => Deposit::STATUS_PENDING,
        ]);
        $payment = Payment::create([
            'reference' => 'DMS-PAY-SAN-1',
            'user_id' => $user->id,
            'deposit_id' => $deposit->id,
            'gateway' => Payment::GATEWAY_PAYSTACK,
            'amount_kobo' => 100000,
            'currency' => 'NGN',
            'status' => Payment::STATUS_INITIALIZED,
        ]);

        app(WalletLedgerService::class)->settleVerifiedPaystackDeposit($payment->reference, [
            'reference' => $payment->reference,
            'status' => 'success',
            'amount_kobo' => 100000,
            'currency' => 'NGN',
            'channel' => 'card',
            'paid_at' => now()->toIso8601String(),
            'raw' => [
                'status' => true,
                'message' => 'Verification successful',
                'data' => [
                    'id' => 987654321,
                    'reference' => $payment->reference,
                    'status' => 'success',
                    'amount' => 100000,
                    'currency' => 'NGN',
                    'channel' => 'card',
                    'ip_address' => '197.210.1.5',
                    'authorization' => [
                        'authorization_code' => 'AUTH_secret_reusable_code',
                        'last4' => '4081',
                    ],
                    'customer' => [
                        'email' => 'sensitive@customer.test',
                        'phone' => '08099998888',
                    ],
                ],
            ],
        ]);

        $storedPayload = json_encode($payment->fresh()->gateway_payload);
        $this->assertStringNotContainsString('AUTH_secret_reusable_code', (string) $storedPayload);
        $this->assertStringNotContainsString('sensitive@customer.test', (string) $storedPayload);
        $this->assertStringNotContainsString('197.210.1.5', (string) $storedPayload);
        $this->assertStringContainsString('DMS-PAY-SAN-1', (string) $storedPayload);

        // 5. Paystack reconciliation backoff prevents repeated polling of abandoned checkouts.
        $abandonedDep = Deposit::create([
            'reference' => 'DMS-DEP-BOFF-1',
            'idempotency_key' => 'idem-boff-1',
            'user_id' => $user->id,
            'wallet_id' => $wallet->id,
            'amount_kobo' => 100000,
            'fee_kobo' => 0,
            'net_amount_kobo' => 100000,
            'channel' => 'paystack',
            'status' => Deposit::STATUS_PENDING,
        ]);
        $abandonedPay = Payment::create([
            'reference' => 'DMS-PAY-BOFF-1',
            'user_id' => $user->id,
            'deposit_id' => $abandonedDep->id,
            'gateway' => Payment::GATEWAY_PAYSTACK,
            'amount_kobo' => 100000,
            'currency' => 'NGN',
            'status' => Payment::STATUS_INITIALIZED,
        ]);
        DB::table('payments')->where('id', $abandonedPay->id)->update(['created_at' => now()->subMinutes(10)]);

        Http::fake([
            'https://api.paystack.co/transaction/verify/DMS-PAY-BOFF-1' => Http::response([
                'status' => true,
                'message' => 'Verification successful',
                'data' => [
                    'reference' => 'DMS-PAY-BOFF-1',
                    'status' => 'abandoned',
                    'amount' => 100000,
                    'currency' => 'NGN',
                ],
            ], 200),
        ]);

        $recon = $this->app->make(FinancialReconciliationService::class);

        // First reconciliation polls Paystack once and places DMS-PAY-BOFF-1 in backoff (10m).
        $run1 = $recon->reconcileAll(domains: [FinancialReconciliationService::DOMAIN_PAYSTACK]);
        $this->assertSame(1, $run1['domains']['paystack']['scanned']);
        $this->assertSame(1, $run1['domains']['paystack']['still_pending']);

        // Immediate second reconciliation skips DMS-PAY-BOFF-1 without calling Paystack HTTP!
        $run2 = $recon->reconcileAll(domains: [FinancialReconciliationService::DOMAIN_PAYSTACK]);
        $this->assertSame(0, $run2['domains']['paystack']['scanned']);
        Http::assertSentCount(1);
    }
}
