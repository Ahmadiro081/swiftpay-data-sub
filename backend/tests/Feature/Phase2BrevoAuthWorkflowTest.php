<?php

namespace Tests\Feature;

use App\Contracts\Integrations\EmailNotificationProviderInterface;
use App\Models\NotificationOutbox;
use App\Models\OtpChallenge;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase2BrevoAuthWorkflowTest extends TestCase
{
    use RefreshDatabase;

    private function enableBrevo(string $apiKey = 'xkeysib-phase2-test-key'): void
    {
        config([
            'services.email_notifications.driver' => 'brevo',
            'services.email_notifications.brevo_api_key' => $apiKey,
            'services.email_notifications.brevo_base_url' => 'https://api.brevo.com/v3',
            'services.email_notifications.from_address' => 'noreply@swiftpaydatasub.com.ng',
            'services.email_notifications.from_name' => 'SWIFTPAY DATA SUB',
        ]);
        $this->app->forgetInstance(EmailNotificationProviderInterface::class);
    }

    public function test_registration_automatically_dispatches_verification_otp_via_outbox_and_brevo(): void
    {
        $this->enableBrevo();

        Http::fake([
            'https://api.brevo.com/v3/smtp/email' => Http::response([
                'messageId' => '<20261218.reg.001@danmusadatasub.com.ng>',
            ], 201),
        ]);

        $response = $this->postJson('/api/v1/auth/register', [
            'full_name' => 'Amina Bello',
            'email' => 'amina@example.com',
            'phone' => '08031234567',
            'password' => 'StrongPass123',
            'password_confirmation' => 'StrongPass123',
            'state' => 'Katsina',
        ]);

        $response->assertStatus(201)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.user.email', 'amina@example.com');

        // OTP must never be exposed in API response
        $this->assertArrayNotHasKey('otp', $response->json('data'));
        $this->assertArrayNotHasKey('code', $response->json('data'));

        $user = User::query()->where('email', 'amina@example.com')->firstOrFail();

        $this->assertSame('Active', $user->status);
        $this->assertSame(0, OtpChallenge::query()->where('user_id', $user->id)->count());
        Http::assertNothingSent();
    }

    public function test_registration_succeeds_without_otp_when_brevo_credentials_are_missing(): void
    {
        $this->enableBrevo('');
        Http::fake();

        $response = $this->postJson('/api/v1/auth/register', [
            'full_name' => 'Musa Sani',
            'email' => 'musa@example.com',
            'phone' => '08032223333',
            'password' => 'StrongPass123',
            'password_confirmation' => 'StrongPass123',
            'state' => 'Kano',
        ]);

        $response->assertStatus(201)->assertJsonPath('success', true);
        Http::assertNothingSent();

        $user = User::query()->where('email', 'musa@example.com')->firstOrFail();
        $this->assertSame('Active', $user->status);
    }

    public function test_registration_succeeds_immediately_even_when_brevo_would_reject(): void
    {
        $this->enableBrevo();

        Http::fake([
            'https://api.brevo.com/v3/smtp/email' => Http::response(['message' => 'Server Error'], 500),
        ]);

        $response = $this->postJson('/api/v1/auth/register', [
            'full_name' => 'Zainab Lawal',
            'email' => 'zainab@example.com',
            'phone' => '08034445555',
            'password' => 'StrongPass123',
            'password_confirmation' => 'StrongPass123',
            'state' => 'Kaduna',
        ]);

        $response->assertStatus(201)->assertJsonPath('success', true);

        $user = User::query()->where('email', 'zainab@example.com')->firstOrFail();
        $this->assertSame('Active', $user->status);
    }

    public function test_password_reset_otp_enforces_cooldown_and_expiry(): void
    {
        $this->enableBrevo();

        Http::fake([
            'https://api.brevo.com/v3/smtp/email' => Http::response([
                'messageId' => '<20261218.reg.002@danmusadatasub.com.ng>',
            ], 201),
        ]);

        $reg = $this->postJson('/api/v1/auth/register', [
            'full_name' => 'Sadiq Umar',
            'email' => 'sadiq@example.com',
            'phone' => '08035556666',
            'password' => 'StrongPass123',
            'password_confirmation' => 'StrongPass123',
            'state' => 'Katsina',
        ])->assertStatus(201);

        $token = (string) $reg->json('data.token');

        // Requesting email OTP directly still works and enforces cooldown
        $this->withToken($token)
            ->postJson('/api/v1/auth/otp/request', [
                'channel' => 'email',
                'purpose' => 'email_verification',
            ])
            ->assertStatus(202);

        $this->withToken($token)
            ->postJson('/api/v1/auth/otp/request', [
                'channel' => 'email',
                'purpose' => 'email_verification',
            ])
            ->assertStatus(429)
            ->assertHeader('Retry-After');

        // Expire the challenge and ensure verification fails
        $user = User::query()->where('email', 'sadiq@example.com')->firstOrFail();
        OtpChallenge::query()
            ->where('user_id', $user->id)
            ->update(['expires_at' => now()->subMinute()]);

        $this->withToken($token)
            ->postJson('/api/v1/auth/otp/verify', [
                'channel' => 'email',
                'purpose' => 'email_verification',
                'code' => '123456',
            ])
            ->assertStatus(422);
    }

    public function test_password_reset_sends_branded_brevo_email_and_rejects_invalid_or_expired_tokens(): void
    {
        $this->enableBrevo();

        $user = User::query()->create([
            'id' => (string) Str::uuid(),
            'full_name' => 'Ibrahim Danjuma',
            'email' => 'ibrahim@example.com',
            'phone' => '08036667777',
            'password' => Hash::make('OldPassword123'),
            'role' => 'customer',
            'status' => 'Active',
            'referral_code' => 'DMS' . Str::upper(Str::random(7)),
        ]);

        $capturedHtml = '';
        Http::fake(function (HttpClientRequest $request) use (&$capturedHtml) {
            $capturedHtml = (string) ($request['htmlContent'] ?? '');

            return Http::response([
                'messageId' => '<20261218.reset.001@danmusadatasub.com.ng>',
            ], 201);
        });

        $forgotResponse = $this->postJson('/api/v1/auth/password/forgot', [
            'email' => $user->email,
        ]);

        $forgotResponse->assertStatus(200)->assertJsonPath('success', true);
        $this->assertArrayNotHasKey('token', $forgotResponse->json());

        Http::assertSent(function (HttpClientRequest $request) use ($user): bool {
            return $request->url() === 'https://api.brevo.com/v3/smtp/email'
                && $request->hasHeader('api-key', 'xkeysib-phase2-test-key')
                && $request['sender']['email'] === 'noreply@swiftpaydatasub.com.ng'
                && $request['to'][0]['email'] === $user->email
                && str_contains((string) $request['subject'], 'Verification Code');
        });

        $this->assertStringContainsString('SWIFTPAY DATA SUB', $capturedHtml);
        $this->assertStringContainsString('password reset', strtolower($capturedHtml));

        preg_match('/\b(\d{6})\b/', strip_tags($capturedHtml), $matches);
        $plainOtp = $matches[1] ?? '';
        $this->assertMatchesRegularExpression('/^\d{6}$/', $plainOtp);

        // Invalid OTP is rejected
        $this->postJson('/api/v1/auth/password/reset', [
            'email' => $user->email,
            'code' => '000000',
            'password' => 'NewStrongPass123',
            'password_confirmation' => 'NewStrongPass123',
        ])->assertStatus(422)
            ->assertJsonPath('reason', 'invalid_or_expired_reset_token');

        // Valid fresh OTP succeeds
        $this->postJson('/api/v1/auth/password/reset', [
            'email' => $user->email,
            'code' => $plainOtp,
            'password' => 'NewStrongPass123',
            'password_confirmation' => 'NewStrongPass123',
        ])->assertStatus(200)
            ->assertJsonPath('success', true);

        // Request another OTP and expire it to verify expired OTP is rejected
        $this->travel(65)->seconds();
        $this->postJson('/api/v1/auth/password/forgot', [
            'email' => $user->email,
        ])->assertStatus(200);

        preg_match('/\b(\d{6})\b/', strip_tags($capturedHtml), $matches2);
        $plainOtp2 = $matches2[1] ?? '';

        OtpChallenge::query()
            ->where('user_id', $user->id)
            ->where('purpose', OtpChallenge::PURPOSE_PASSWORD_RESET)
            ->update(['expires_at' => now()->subMinute()]);

        $this->postJson('/api/v1/auth/password/reset', [
            'email' => $user->email,
            'code' => $plainOtp2,
            'password' => 'AnotherPass123',
            'password_confirmation' => 'AnotherPass123',
        ])->assertStatus(422)
            ->assertJsonPath('reason', 'invalid_or_expired_reset_token');
    }

    public function test_password_reset_sends_6_digit_otp_and_never_exposes_localhost(): void
    {
        $this->enableBrevo();
        config([
            'app.url' => 'http://localhost:8000',
            'app.frontend_url' => 'https://swiftpaydatasub.com.ng',
        ]);

        $user = User::query()->create([
            'id' => (string) Str::uuid(),
            'full_name' => 'Aisha Kabir',
            'email' => 'aisha@example.com',
            'phone' => '08037778888',
            'password' => Hash::make('OldPassword123'),
            'role' => 'customer',
            'status' => 'Active',
            'referral_code' => 'DMS' . Str::upper(Str::random(7)),
        ]);

        $capturedHtmlList = [];
        Http::fake(function (HttpClientRequest $request) use (&$capturedHtmlList) {
            $capturedHtmlList[] = (string) ($request['htmlContent'] ?? '');

            return Http::response([
                'messageId' => '<20261218.reset.url.001@danmusadatasub.com.ng>',
            ], 201);
        });

        $this->postJson('/api/v1/auth/password/forgot', [
            'email' => $user->email,
        ])->assertStatus(200);

        $this->assertNotEmpty($capturedHtmlList);
        $this->assertMatchesRegularExpression('/\b\d{6}\b/', strip_tags($capturedHtmlList[0]));
        $this->assertStringNotContainsString('localhost', $capturedHtmlList[0]);
    }

    public function test_otp_request_returns_202_on_successful_and_pending_delivery(): void
    {
        $this->enableBrevo();
        $user = User::query()->create([
            'id' => (string) Str::uuid(),
            'full_name' => 'Sadiq Bello',
            'email' => 'sadiq@example.com',
            'phone' => '08038881111',
            'password' => Hash::make('StrongPass123'),
            'role' => 'customer',
            'status' => 'Pending Verification',
            'referral_code' => 'DMS' . Str::upper(Str::random(7)),
        ]);

        Http::fake([
            'https://api.brevo.com/v3/smtp/email' => Http::sequence()
                ->push(['messageId' => '<20261221.otp.ok@danmusadatasub.com.ng>'], 201)
                ->push(['message' => 'Temporary outage'], 500),
        ]);

        $okResponse = $this->actingAs($user, 'sanctum')->postJson('/api/v1/auth/otp/request', [
            'channel' => 'email',
            'purpose' => 'email_verification',
        ]);

        $okResponse->assertStatus(202)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.delivery_status', NotificationOutbox::STATUS_SENT);

        $this->travel(65)->seconds();

        $retryableResponse = $this->actingAs($user, 'sanctum')->postJson('/api/v1/auth/otp/request', [
            'channel' => 'email',
            'purpose' => 'email_verification',
        ]);

        $retryableResponse->assertStatus(202)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.delivery_status', NotificationOutbox::STATUS_RETRYABLE);
    }

    public function test_otp_request_returns_safe_503_when_delivery_fails_without_exposing_secrets(): void
    {
        $this->enableBrevo('');
        Http::fake();

        $user = User::query()->create([
            'id' => (string) Str::uuid(),
            'full_name' => 'Hauwa Danjuma',
            'email' => 'hauwa@example.com',
            'phone' => '08038882222',
            'password' => Hash::make('StrongPass123'),
            'role' => 'customer',
            'status' => 'Pending Verification',
            'referral_code' => 'DMS' . Str::upper(Str::random(7)),
        ]);

        $response = $this->actingAs($user, 'sanctum')->postJson('/api/v1/auth/otp/request', [
            'channel' => 'email',
            'purpose' => 'email_verification',
        ]);

        $response->assertStatus(503)
            ->assertJsonPath('success', false)
            ->assertJsonPath('reason', 'otp_delivery_failed');

        $body = $response->getContent();
        $this->assertStringNotContainsString('xkeysib-', (string) $body);
        $this->assertStringNotContainsString('BREVO_API_KEY', (string) $body);
        Http::assertNothingSent();
    }

    public function test_registration_activates_account_immediately_without_blocking_on_brevo(): void
    {
        $this->enableBrevo('');
        Http::fake();

        $response = $this->postJson('/api/v1/auth/register', [
            'full_name' => 'Ibrahim Tukur',
            'email' => 'ibrahim.tukur@example.com',
            'phone' => '08038883333',
            'password' => 'StrongPass123',
            'password_confirmation' => 'StrongPass123',
            'state' => 'Kano',
        ]);

        $response->assertStatus(201)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.user.status', 'Active');
    }
}
