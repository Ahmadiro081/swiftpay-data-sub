<?php

namespace Tests\Feature;

use App\Contracts\Integrations\EmailNotificationProviderInterface;
use App\Contracts\Integrations\SmsProviderInterface;
use App\Exceptions\NotificationProviderException;
use App\Models\Deposit;
use App\Models\NotificationOutbox;
use App\Models\OtpChallenge;
use App\Models\Payment;
use App\Models\User;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\Notifications\Email\MockEmailNotificationProvider;
use App\Services\Notifications\Email\NullEmailNotificationProvider;
use App\Services\Notifications\NotificationOutboxService;
use App\Services\Notifications\NotificationResponseNormalizer;
use App\Services\Notifications\Sms\MockSmsProvider;
use App\Services\Notifications\Sms\NullSmsProvider;
use App\Services\WalletLedgerService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use InvalidArgumentException;
use Laravel\Sanctum\Sanctum;
use RuntimeException;
use Tests\TestCase;

class NotificationAndOtpInfrastructureTest extends TestCase
{
    use RefreshDatabase;

    private MockSmsProvider $mockSms;
    private MockEmailNotificationProvider $mockEmail;

    protected function setUp(): void
    {
        parent::setUp();

        // Hard safety guard: run migrations and tests strictly on isolated SQLite :memory:.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.sms.driver', 'mock');
        config()->set('services.email_notifications.driver', 'mock');
        config()->set('notifications.otp', [
            'length' => 6,
            'ttl_seconds' => 600,
            'max_attempts' => 5,
            'resend_cooldown_seconds' => 60,
            'request_rate_limit_per_minute' => 10,
            'verify_rate_limit_per_minute' => 20,
        ]);
        config()->set('notifications.outbox', [
            'max_attempts' => 3,
            'retry_backoff_seconds' => [30, 120, 300],
        ]);

        $this->mockSms = new MockSmsProvider();
        $this->mockEmail = new MockEmailNotificationProvider();

        $this->app->instance(SmsProviderInterface::class, $this->mockSms);
        $this->app->instance(EmailNotificationProviderInterface::class, $this->mockEmail);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(array $overrides = []): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => $overrides['full_name'] ?? 'Notification Test User',
            'email' => $overrides['email'] ?? "notify-{$suffix}@danmusa.test",
            'phone' => array_key_exists('phone', $overrides)
                ? $overrides['phone']
                : ('080' . random_int(10000000, 99999999)),
            'password' => 'TestPass123!',
            'role' => 'customer',
            'status' => $overrides['user_status'] ?? 'Pending Verification',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $available = $overrides['available_balance_kobo'] ?? 500000;
        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => $available,
            'ledger_balance_kobo' => $available,
            'locked_balance_kobo' => 0,
            'status' => $overrides['wallet_status'] ?? 'active',
        ]);

        return compact('user', 'wallet');
    }

    private function extractSixDigitOtp(string $message): string
    {
        $matched = preg_match('/\b(\d{6})\b/', $message, $matches);
        $this->assertSame(1, $matched, 'Expected a 6-digit OTP in mock provider message.');

        return $matches[1];
    }

    public function test_null_sms_and_email_providers_fail_closed_and_container_binds_drivers(): void
    {
        $nullSms = new NullSmsProvider();
        $this->assertSame('null', $nullSms->providerName());

        try {
            $nullSms->send('08031234567', 'Hello');
            $this->fail('Expected NullSmsProvider::send to throw NotificationProviderException.');
        } catch (NotificationProviderException $e) {
            $this->assertFalse($e->isRetryable);
            $this->assertSame(503, $e->httpStatus);
            $this->assertSame('sms_provider_not_configured', $e->errorCode);
        }

        try {
            $nullSms->sendOtp('08031234567', 'Code 123456');
            $this->fail('Expected NullSmsProvider::sendOtp to throw NotificationProviderException.');
        } catch (NotificationProviderException $e) {
            $this->assertFalse($e->isRetryable);
            $this->assertSame(503, $e->httpStatus);
        }

        $nullEmail = new NullEmailNotificationProvider();
        $this->assertSame('null', $nullEmail->providerName());

        try {
            $nullEmail->send('user@danmusa.test', 'Subject', 'Body');
            $this->fail('Expected NullEmailNotificationProvider::send to throw NotificationProviderException.');
        } catch (NotificationProviderException $e) {
            $this->assertFalse($e->isRetryable);
            $this->assertSame(503, $e->httpStatus);
            $this->assertSame('email_provider_not_configured', $e->errorCode);
        }

        // Container driver bindings for SMS & Email.
        $this->app->forgetInstance(SmsProviderInterface::class);
        config()->set('services.sms.driver', 'null');
        $this->assertInstanceOf(NullSmsProvider::class, $this->app->make(SmsProviderInterface::class));

        config()->set('services.sms.driver', 'mock');
        $this->assertInstanceOf(MockSmsProvider::class, $this->app->make(SmsProviderInterface::class));

        $this->app->forgetInstance(EmailNotificationProviderInterface::class);
        config()->set('services.email_notifications.driver', 'null');
        $this->assertInstanceOf(NullEmailNotificationProvider::class, $this->app->make(EmailNotificationProviderInterface::class));

        config()->set('services.email_notifications.driver', 'mock');
        $this->assertInstanceOf(MockEmailNotificationProvider::class, $this->app->make(EmailNotificationProviderInterface::class));

        // Invalid driver fails closed with InvalidArgumentException.
        config()->set('services.sms.driver', 'unsupported_vendor');
        try {
            $this->app->make(SmsProviderInterface::class);
            $this->fail('Expected InvalidArgumentException for unsupported SMS driver.');
        } catch (InvalidArgumentException $e) {
            $this->assertStringContainsString('Unsupported SMS provider driver', $e->getMessage());
        }

        config()->set('services.email_notifications.driver', 'unsupported_mailer');
        $this->expectException(InvalidArgumentException::class);
        $this->app->make(EmailNotificationProviderInterface::class);
    }

    public function test_otp_auth_security_hashing_encryption_log_scrubbing_and_zero_plaintext_exposure(): void
    {
        // Unauthenticated access rejected with 401.
        $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'sms',
            'purpose' => 'account_verification',
        ])->assertStatus(401);

        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'sms',
            'purpose' => 'account_verification',
            'code' => '123456',
        ])->assertStatus(401);

        // Suspended account rejected with 403 without sending any message.
        ['user' => $suspended] = $this->createUserWithWallet(['user_status' => 'Suspended']);
        Sanctum::actingAs($suspended);

        $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'sms',
            'purpose' => 'account_verification',
        ])->assertStatus(403)->assertJsonPath('reason', 'user_not_eligible');

        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'sms',
            'purpose' => 'account_verification',
            'code' => '123456',
        ])->assertStatus(403)->assertJsonPath('reason', 'user_not_eligible');
        $this->assertCount(0, $this->mockSms->recordedMessages);

        // User with no phone cannot request SMS OTP.
        ['user' => $noPhoneUser] = $this->createUserWithWallet(['phone' => null]);
        Sanctum::actingAs($noPhoneUser);
        $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'sms',
            'purpose' => 'phone_verification',
        ])->assertStatus(422)->assertJsonPath('reason', 'destination_unavailable');

        // Valid SMS OTP request by authenticated user.
        ['user' => $user] = $this->createUserWithWallet([
            'phone' => '08031234567',
            'email' => 'amina@danmusa.test',
        ]);
        Sanctum::actingAs($user);

        $logs = [];
        Log::listen(function (MessageLogged $event) use (&$logs): void {
            $logs[] = $event->message . ' ' . json_encode($event->context);
        });

        $res = $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'sms',
            'purpose' => 'account_verification',
        ]);

        $res->assertStatus(202)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.channel', 'sms')
            ->assertJsonPath('data.purpose', 'account_verification')
            ->assertJsonPath('data.destination_masked', '080****4567')
            ->assertJsonPath('data.expires_in_seconds', 600)
            ->assertJsonPath('data.resend_cooldown_seconds', 60);

        $this->assertCount(1, $this->mockSms->recordedMessages);
        $this->assertSame(SmsProviderInterface::CATEGORY_OTP, $this->mockSms->recordedMessages[0]['category']);
        $this->assertSame('08031234567', $this->mockSms->recordedMessages[0]['recipient']);

        $plainOtp = $this->extractSixDigitOtp($this->mockSms->recordedMessages[0]['message']);

        // 1. API response NEVER contains OTP or raw phone or hashes.
        $this->assertStringNotContainsString($plainOtp, $res->getContent());
        $this->assertStringNotContainsString('08031234567', $res->getContent());
        $this->assertArrayNotHasKey('otp', $res->json('data'));
        $this->assertArrayNotHasKey('code', $res->json('data'));

        // 2. otp_challenges DB row NEVER contains plaintext OTP; hidden fields excluded from serialization.
        $rawChallenge = DB::table('otp_challenges')->where('user_id', $user->id)->first();
        $this->assertNotNull($rawChallenge);
        $this->assertNotSame($plainOtp, $rawChallenge->otp_hash);
        $this->assertStringNotContainsString($plainOtp, (string) $rawChallenge->otp_hash);
        $this->assertStringNotContainsString($plainOtp, (string) ($rawChallenge->metadata ?? ''));
        $this->assertStringNotContainsString('08031234567', (string) $rawChallenge->destination_hash);

        $challengeModel = OtpChallenge::query()->findOrFail($rawChallenge->id);
        $this->assertArrayNotHasKey('otp_hash', $challengeModel->toArray());
        $this->assertArrayNotHasKey('destination_hash', $challengeModel->toArray());

        // 3. notification_outbox DB row encrypts recipient, scrubs sensitive OTP payload after sent, and hides fields.
        $rawOutbox = DB::table('notification_outbox')->where('user_id', $user->id)->first();
        $this->assertNotNull($rawOutbox);
        $this->assertSame(NotificationOutbox::STATUS_SENT, $rawOutbox->status);
        $this->assertNull($rawOutbox->payload, 'Sensitive OTP outbox payload must be scrubbed after sent.');
        $this->assertStringNotContainsString('08031234567', (string) $rawOutbox->recipient);
        $this->assertStringNotContainsString($plainOtp, (string) ($rawOutbox->metadata ?? ''));

        $outboxModel = NotificationOutbox::query()->findOrFail($rawOutbox->id);
        $this->assertArrayNotHasKey('recipient', $outboxModel->toArray());
        $this->assertArrayNotHasKey('payload', $outboxModel->toArray());

        // 4. Logs NEVER contain the plaintext OTP.
        $this->assertStringNotContainsString($plainOtp, implode("\n", $logs));
    }

    public function test_email_otp_verification_activates_pending_account_and_enforces_single_use(): void
    {
        ['user' => $user] = $this->createUserWithWallet([
            'email' => 'ibrahim@danmusa.test',
            'user_status' => 'Pending Verification',
        ]);
        $this->assertNull($user->email_verified_at);

        Sanctum::actingAs($user);

        $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'email',
            'purpose' => 'account_verification',
        ])->assertStatus(202)
            ->assertJsonPath('data.destination_masked', 'ib***@danmusa.test');

        $this->assertCount(1, $this->mockEmail->recordedEmails);
        $plainOtp = $this->extractSixDigitOtp($this->mockEmail->recordedEmails[0]['text_body']);

        // Verify succeeds, sets email_verified_at, and promotes status to Active.
        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'email',
            'purpose' => 'account_verification',
            'code' => $plainOtp,
        ])->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.verified', true)
            ->assertJsonPath('data.account_status', 'Active')
            ->assertJsonPath('data.email_verified', true);

        $user->refresh();
        $this->assertSame('Active', $user->status);
        $this->assertNotNull($user->email_verified_at);

        // Single-use enforcement: reusing the exact same code fails with generic 422.
        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'email',
            'purpose' => 'account_verification',
            'code' => $plainOtp,
        ])->assertStatus(422)
            ->assertJsonPath('success', false)
            ->assertJsonPath('reason', 'otp_invalid')
            ->assertJsonPath('message', 'Invalid or expired verification code.');
    }

    public function test_otp_max_attempts_expiry_cross_purpose_isolation_and_anti_enumeration(): void
    {
        config()->set('notifications.otp.max_attempts', 3);
        config()->set('notifications.otp.ttl_seconds', 300);

        ['user' => $user] = $this->createUserWithWallet();
        Sanctum::actingAs($user);

        // 1. No active challenge returns generic 422 (anti-enumeration).
        $missingRes = $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'sms',
            'purpose' => 'transaction_security',
            'code' => '000000',
        ])->assertStatus(422)
            ->assertJsonPath('reason', 'otp_invalid')
            ->assertJsonPath('message', 'Invalid or expired verification code.');

        // 2. Request OTP and exhaust max_attempts = 3 with wrong codes.
        $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'sms',
            'purpose' => 'transaction_security',
        ])->assertStatus(202);

        $trueOtp = $this->extractSixDigitOtp($this->mockSms->recordedMessages[0]['message']);
        $wrongOtp = $trueOtp === '999999' ? '888888' : '999999';

        // Cross-purpose attempt fails without consuming the transaction_security OTP.
        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'sms',
            'purpose' => 'phone_verification',
            'code' => $trueOtp,
        ])->assertStatus(422)
            ->assertJsonPath('reason', 'otp_invalid')
            ->assertJsonPath('message', $missingRes->json('message'));

        // Cross-channel attempt fails without consuming the SMS OTP.
        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'email',
            'purpose' => 'transaction_security',
            'code' => $trueOtp,
        ])->assertStatus(422)
            ->assertJsonPath('reason', 'otp_invalid');

        // 3 consecutive wrong attempts must persist and permanently lock the challenge.
        for ($i = 1; $i <= 3; $i++) {
            $this->postJson('/api/v1/auth/otp/verify', [
                'channel' => 'sms',
                'purpose' => 'transaction_security',
                'code' => $wrongOtp,
            ])->assertStatus(422)
                ->assertJsonPath('reason', 'otp_invalid')
                ->assertJsonPath('message', 'Invalid or expired verification code.');
        }

        $challenge = OtpChallenge::query()->where('user_id', $user->id)->firstOrFail();
        $this->assertSame(3, $challenge->attempts);
        $this->assertNotNull($challenge->invalidated_at);

        // Even submitting the TRUE code after lockout fails with the exact same generic error.
        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'sms',
            'purpose' => 'transaction_security',
            'code' => $trueOtp,
        ])->assertStatus(422)
            ->assertJsonPath('reason', 'otp_invalid')
            ->assertJsonPath('message', 'Invalid or expired verification code.');

        // 3. Expiry test: advance past cooldown, request fresh OTP, then advance past TTL (300s).
        $this->travel(65)->seconds();

        $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'sms',
            'purpose' => 'transaction_security',
        ])->assertStatus(202);

        $expiringOtp = $this->extractSixDigitOtp($this->mockSms->recordedMessages[1]['message']);

        $this->travel(305)->seconds();

        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'sms',
            'purpose' => 'transaction_security',
            'code' => $expiringOtp,
        ])->assertStatus(422)
            ->assertJsonPath('reason', 'otp_invalid')
            ->assertJsonPath('message', 'Invalid or expired verification code.');
    }

    public function test_otp_resend_cooldown_supersedes_prior_otp_and_rate_limits_enforced(): void
    {
        ['user' => $user] = $this->createUserWithWallet();
        Sanctum::actingAs($user);

        // 1. First request succeeds.
        $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'sms',
            'purpose' => 'phone_verification',
        ])->assertStatus(202);

        $firstOtp = $this->extractSixDigitOtp($this->mockSms->recordedMessages[0]['message']);

        // 2. Immediate resend blocked by cooldown with Retry-After header.
        $cooldownRes = $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'sms',
            'purpose' => 'phone_verification',
        ])->assertStatus(429)
            ->assertJsonPath('reason', 'otp_cooldown');
        $this->assertNotNull($cooldownRes->headers->get('Retry-After'));
        $this->assertCount(1, $this->mockSms->recordedMessages);

        // 3. After cooldown expires, new OTP supersedes and invalidates the first OTP.
        $this->travel(61)->seconds();

        $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'sms',
            'purpose' => 'phone_verification',
        ])->assertStatus(202);

        $this->assertCount(2, $this->mockSms->recordedMessages);
        $secondOtp = $this->extractSixDigitOtp($this->mockSms->recordedMessages[1]['message']);

        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'sms',
            'purpose' => 'phone_verification',
            'code' => $firstOtp,
        ])->assertStatus(422)->assertJsonPath('reason', 'otp_invalid');

        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'sms',
            'purpose' => 'phone_verification',
            'code' => $secondOtp,
        ])->assertOk()->assertJsonPath('data.verified', true);

        // 4. Rate limits on OTP request & verify endpoints.
        ['user' => $rlUser] = $this->createUserWithWallet();
        Sanctum::actingAs($rlUser);

        config()->set('notifications.otp.request_rate_limit_per_minute', 2);
        config()->set('notifications.otp.verify_rate_limit_per_minute', 2);
        RateLimiter::clear('otp-request:' . $rlUser->getAuthIdentifier() . '|127.0.0.1');
        RateLimiter::clear('otp-verify:' . $rlUser->getAuthIdentifier() . '|127.0.0.1');

        // Use distinct purposes so cooldown does not mask the HTTP rate limiter.
        $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'email',
            'purpose' => 'account_verification',
        ])->assertStatus(202);

        $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'email',
            'purpose' => 'transaction_security',
        ])->assertStatus(202);

        $this->postJson('/api/v1/auth/otp/request', [
            'channel' => 'email',
            'purpose' => 'login_2fa',
        ])->assertStatus(429);

        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'email',
            'purpose' => 'account_verification',
            'code' => '111111',
        ])->assertStatus(422);

        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'email',
            'purpose' => 'account_verification',
            'code' => '222222',
        ])->assertStatus(422);

        $this->postJson('/api/v1/auth/otp/verify', [
            'channel' => 'email',
            'purpose' => 'account_verification',
            'code' => '333333',
        ])->assertStatus(429);
    }

    public function test_outbox_idempotency_states_retries_backoff_permanent_failure_and_redaction(): void
    {
        ['user' => $user] = $this->createUserWithWallet([
            'email' => 'receipt@danmusa.test',
            'phone' => '08091234567',
        ]);

        /** @var NotificationOutboxService $outbox */
        $outbox = $this->app->make(NotificationOutboxService::class);

        // 1. Idempotency prevents duplicate notification enqueue for the same deposit reference.
        $first = $outbox->enqueueWalletDepositNotification($user, 'DMS-DEP-20261213-AAA', 250000, 'email');
        $second = $outbox->enqueueWalletDepositNotification($user, 'DMS-DEP-20261213-AAA', 250000, 'email');

        $this->assertTrue($first['created']);
        $this->assertFalse($second['created']);
        $this->assertSame($first['outbox']->id, $second['outbox']->id);
        $this->assertSame(NotificationOutbox::STATUS_PENDING, $first['outbox']->status);
        $this->assertCount(0, $this->mockEmail->recordedEmails, 'enqueue() must never send externally.');

        // 2. Transient provider timeout transitions pending -> retryable with future backoff.
        $this->mockEmail->setDefaultOutcome('timeout');
        $afterTimeout = $outbox->dispatch($first['outbox']->id);

        $this->assertSame(NotificationOutbox::STATUS_RETRYABLE, $afterTimeout->status);
        $this->assertSame(1, $afterTimeout->attempts);
        $this->assertSame('email_timeout', $afterTimeout->last_error_code);
        $this->assertTrue($afterTimeout->next_attempt_at->isFuture());
        $this->assertCount(1, $this->mockEmail->recordedEmails);

        // Dispatch before backoff window expires must be a no-op.
        $tooEarly = $outbox->dispatch($first['outbox']->id);
        $this->assertSame(1, $tooEarly->attempts);
        $this->assertCount(1, $this->mockEmail->recordedEmails);

        // 3. Advance past retry backoff (30s); provider recovers -> sent via dispatchDue().
        $this->travel(35)->seconds();
        $this->mockEmail->setDefaultOutcome(EmailNotificationProviderInterface::OUTCOME_SENT);

        $batch = $outbox->dispatchDue(10);
        $this->assertSame(1, $batch['processed']);
        $this->assertSame(1, $batch['sent']);

        $sentRecord = $first['outbox']->fresh();
        $this->assertSame(NotificationOutbox::STATUS_SENT, $sentRecord->status);
        $this->assertSame(2, $sentRecord->attempts);
        $this->assertNotNull($sentRecord->sent_at);
        $this->assertNotNull($sentRecord->provider_message_id);

        // Re-dispatching an already-sent notification is an idempotent no-op (never sends twice).
        $outbox->dispatch($sentRecord->id, forceNow: true);
        $this->assertCount(2, $this->mockEmail->recordedEmails);

        // 4. Retryable failures exhaust max_attempts -> terminal failed.
        $exhausted = $outbox->enqueue(
            channel: 'sms',
            eventType: 'security_alert',
            recipient: '08091234567',
            payload: ['category' => 'transactional', 'message' => 'Login detected.'],
            idempotencyKey: 'ntf:sms:exhaust:1',
            user: $user,
            maxAttempts: 2,
        )['outbox'];

        $this->mockSms->setDefaultOutcome(SmsProviderInterface::OUTCOME_RETRYABLE);
        $attempt1 = $outbox->dispatch($exhausted->id);
        $this->assertSame(NotificationOutbox::STATUS_RETRYABLE, $attempt1->status);
        $this->assertSame(1, $attempt1->attempts);

        $this->travel(35)->seconds();
        $attempt2 = $outbox->dispatch($exhausted->id);
        $this->assertSame(NotificationOutbox::STATUS_FAILED, $attempt2->status);
        $this->assertSame(2, $attempt2->attempts);
        $this->assertNotNull($attempt2->failed_at);
        $this->assertNull($attempt2->next_attempt_at);

        // 5. Permanent non-retryable error fails immediately on attempt 1 and redacts secrets/OTPs in errors.
        $this->mockSms->usingSendHandler(function (): array {
            throw new NotificationProviderException(
                'Provider failed with Bearer secret_token_xyz for code 654321 and sk_live_abc123',
                isRetryable: false,
                errorCode: 'sms_rejected',
                httpStatus: 400,
            );
        });

        $sensitiveFail = $outbox->enqueue(
            channel: 'sms',
            eventType: 'otp_login_2fa',
            recipient: '08091234567',
            payload: ['category' => 'otp', 'message' => 'Your code is 654321'],
            idempotencyKey: 'ntf:sms:sensitive-fail:1',
            user: $user,
            isSensitive: true,
        )['outbox'];

        $failedSensitive = $outbox->dispatch($sensitiveFail->id);
        $this->assertSame(NotificationOutbox::STATUS_FAILED, $failedSensitive->status);
        $this->assertSame(1, $failedSensitive->attempts);
        $this->assertNull(DB::table('notification_outbox')->where('id', $sensitiveFail->id)->value('payload'));
        $this->assertStringNotContainsString('654321', (string) $failedSensitive->last_error_message);
        $this->assertStringNotContainsString('secret_token_xyz', (string) $failedSensitive->last_error_message);
        $this->assertStringNotContainsString('sk_live_abc123', (string) $failedSensitive->last_error_message);

        // 6. Metadata sanitization strips forbidden secret/OTP/PIN/body keys.
        $normalizer = new NotificationResponseNormalizer();
        $cleanMeta = $normalizer->sanitizeMetadata([
            'reference' => 'DMS-REF-1',
            'api_key' => 'secret-key',
            'otp_code' => '123456',
            'pin' => '9999-8888',
            'authorization' => 'Bearer abc',
            'raw_message' => 'Sensitive text',
            'nested' => ['status' => 'ok', 'secret_token' => 'nope'],
        ]);
        $this->assertSame(['reference' => 'DMS-REF-1', 'nested' => ['status' => 'ok']], $cleanMeta);
    }

    public function test_external_dispatch_runs_outside_db_tx_and_notification_failures_never_reverse_wallet_transactions(): void
    {
        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet([
            'user_status' => 'Active',
            'available_balance_kobo' => 100000,
        ]);

        // 1. Verify external SMS & Email provider calls execute strictly outside any new DB transaction.
        $baselineTxLevel = DB::transactionLevel();
        $smsTxLevel = null;
        $emailTxLevel = null;

        $this->mockSms->usingSendHandler(function () use (&$smsTxLevel): array {
            $smsTxLevel = DB::transactionLevel();

            return ['status' => 'sent', 'provider_message_id' => 'TX-LVL-SMS'];
        });

        $this->mockEmail->usingSendHandler(function () use (&$emailTxLevel): array {
            $emailTxLevel = DB::transactionLevel();

            return ['status' => 'sent', 'provider_message_id' => 'TX-LVL-EMAIL'];
        });

        /** @var NotificationOutboxService $outbox */
        $outbox = $this->app->make(NotificationOutboxService::class);

        $smsItem = $outbox->enqueueSecurityAlert($user, 'password_change', 'Your password was updated.', 'ntf:txlvl:sms', 'sms')['outbox'];
        $emailItem = $outbox->enqueueSecurityAlert($user, 'password_change', 'Your password was updated.', 'ntf:txlvl:email', 'email')['outbox'];

        $outbox->dispatch($smsItem->id);
        $outbox->dispatch($emailItem->id);

        $this->assertSame($baselineTxLevel, $smsTxLevel);
        $this->assertSame($baselineTxLevel, $emailTxLevel);

        // 2. Complete a real atomic wallet settlement via WalletLedgerService, then trigger a catastrophic notification failure.
        $deposit = Deposit::create([
            'reference' => 'DMS-DEP-20261213-ISO1',
            'idempotency_key' => 'idem-iso-1',
            'user_id' => $user->id,
            'wallet_id' => $wallet->id,
            'amount_kobo' => 500000,
            'fee_kobo' => 0,
            'net_amount_kobo' => 500000,
            'channel' => 'paystack',
            'status' => Deposit::STATUS_PENDING,
        ]);

        $payment = Payment::create([
            'reference' => 'DMS-PAY-20261213-ISO1',
            'user_id' => $user->id,
            'deposit_id' => $deposit->id,
            'gateway' => Payment::GATEWAY_PAYSTACK,
            'amount_kobo' => 500000,
            'currency' => 'NGN',
            'status' => Payment::STATUS_INITIALIZED,
        ]);

        /** @var WalletLedgerService $ledger */
        $ledger = $this->app->make(WalletLedgerService::class);
        $settled = $ledger->settleVerifiedPaystackDeposit($payment->reference, [
            'reference' => $payment->reference,
            'status' => 'success',
            'amount_kobo' => 500000,
            'currency' => 'NGN',
            'channel' => 'card',
            'gateway_reference' => 'PSTK-ISO-1',
            'paid_at' => now()->toIso8601String(),
        ]);

        $this->assertSame(600000, $settled['wallet']->available_balance_kobo);

        // Force catastrophic provider exception during notification dispatch.
        $this->mockEmail->usingSendHandler(function (): array {
            throw new RuntimeException('Upstream email server exploded!');
        });

        $receiptOutbox = $outbox->enqueueTransactionNotification(
            user: $user,
            orderReference: $deposit->reference,
            serviceLabel: 'Wallet Deposit',
            totalChargedKobo: 500000,
            status: 'Successful',
            channel: 'email',
        )['outbox'];

        $dispatched = $outbox->dispatchSafely($receiptOutbox->id);

        // Notification recorded as retryable safely; wallet balance and ledger transaction remain 100% intact!
        $this->assertNotNull($dispatched);
        $this->assertSame(NotificationOutbox::STATUS_RETRYABLE, $dispatched->status);
        $this->assertSame('unexpected_provider_error', $dispatched->last_error_code);

        $wallet->refresh();
        $this->assertSame(600000, $wallet->available_balance_kobo);
        $this->assertSame(600000, $wallet->ledger_balance_kobo);
        $this->assertSame(1, WalletTransaction::where('user_id', $user->id)->count());
        $this->assertSame(Deposit::STATUS_APPROVED, $deposit->fresh()->status);

        // Verify transactional notification content does not expose raw secrets or sensitive PINs.
        $this->assertStringContainsString('Sign in to the SwiftPay app', (string) ($receiptOutbox->payload['text_body'] ?? ''));
    }
}
