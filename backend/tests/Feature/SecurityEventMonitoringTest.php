<?php

namespace Tests\Feature;

use App\Models\SecurityEvent;
use App\Models\User;
use App\Services\Auth\TransactionPinService;
use App\Services\Security\SecurityEventService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class SecurityEventMonitoringTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.paystack', [
            'base_url' => 'https://api.paystack.co',
            'public_key' => 'pk_test_security_events',
            'secret_key' => 'sk_test_security_events_secret',
            'webhook_secret' => 'whsec_test_security_events_key',
            'callback_url' => 'https://swiftpaydatasub.com.ng/wallet/callback',
            'currency' => 'NGN',
            'timeout' => 10,
            'min_deposit_ngn' => 500,
            'max_deposit_ngn' => 2000000,
            'init_rate_limit_per_minute' => 10,
            'verify_rate_limit_per_minute' => 20,
        ]);
    }

    private function createCustomerWithPin(string $pin = '4829'): User
    {
        $suffix = Str::lower(Str::random(8));

        return User::create([
            'full_name' => 'Security Event Customer',
            'email' => "sec-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'transaction_pin_hash' => Hash::make($pin),
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_records_sanitized_security_event_with_masked_ip_and_deduplication(): void
    {
        $user = $this->createCustomerWithPin();
        $service = app(SecurityEventService::class);

        $event = $service->record(
            eventType: 'auth.suspicious_activity',
            severity: SecurityEvent::SEVERITY_CRITICAL,
            actorUserId: (string) $user->id,
            targetUserId: (string) $user->id,
            sourceIp: '192.168.10.45',
            metadata: [
                'reason' => 'repeated_failures',
                'password' => 'secret123',
                'transaction_pin' => '4829',
                'otp' => '998877',
                'access_token' => 'tok_live_abc',
                'webhook_secret' => 'whsec_123',
                'email' => 'leak@example.com',
                'attempts' => 5,
            ],
            dedupeKey: 'suspicious_test:' . $user->id,
            dedupeTtlSeconds: 60,
        );

        $this->assertNotNull($event);
        $this->assertSame('auth.suspicious_activity', $event->event_type);
        $this->assertSame(SecurityEvent::SEVERITY_CRITICAL, $event->severity);
        $this->assertSame('192.168.10.x', $event->source_ip);
        $this->assertSame([
            'reason' => 'repeated_failures',
            'attempts' => 5,
        ], $event->metadata);

        // Duplicate within TTL is suppressed.
        $duplicate = $service->record(
            eventType: 'auth.suspicious_activity',
            severity: SecurityEvent::SEVERITY_CRITICAL,
            actorUserId: (string) $user->id,
            sourceIp: '192.168.10.45',
            metadata: ['reason' => 'repeated_failures'],
            dedupeKey: 'suspicious_test:' . $user->id,
            dedupeTtlSeconds: 60,
        );

        $this->assertNull($duplicate);
        $this->assertSame(1, SecurityEvent::query()->count());
    }

    public function test_records_transaction_pin_lockout_event_without_exposing_pin(): void
    {
        $user = $this->createCustomerWithPin('4829');
        $pinService = app(TransactionPinService::class);

        for ($i = 1; $i <= 4; $i++) {
            $resp = $pinService->verifyForUser($user, '0000');
            $this->assertNotNull($resp);
            $this->assertSame(422, $resp->getStatusCode());
        }

        $this->assertSame(0, SecurityEvent::query()->count());

        // 5th failed attempt triggers lockout and records 1 security event.
        $lockoutResp = $pinService->verifyForUser($user, '0000');
        $this->assertNotNull($lockoutResp);
        $this->assertSame(429, $lockoutResp->getStatusCode());

        $this->assertSame(1, SecurityEvent::query()->count());
        $event = SecurityEvent::query()->firstOrFail();

        $this->assertSame(SecurityEvent::EVENT_PIN_LOCKOUT, $event->event_type);
        $this->assertSame(SecurityEvent::SEVERITY_WARNING, $event->severity);
        $this->assertSame((string) $user->id, $event->actor_user_id);
        $this->assertSame((string) $user->id, $event->target_user_id);
        $this->assertSame(5, $event->metadata['attempts'] ?? null);
        $this->assertArrayNotHasKey('pin', $event->metadata ?? []);
        $this->assertArrayNotHasKey('transaction_pin', $event->metadata ?? []);

        // Subsequent attempt during lockout does not duplicate the event.
        $repeatResp = $pinService->verifyForUser($user, '0000');
        $this->assertNotNull($repeatResp);
        $this->assertSame(429, $repeatResp->getStatusCode());
        $this->assertSame(1, SecurityEvent::query()->count());
    }

    public function test_records_invalid_paystack_webhook_signature_event(): void
    {
        $payload = json_encode([
            'event' => 'charge.success',
            'data' => ['reference' => 'ref_tampered_123', 'amount' => 50000],
        ], JSON_THROW_ON_ERROR);

        $response = $this->withServerVariables(['REMOTE_ADDR' => '41.203.72.19'])
            ->withHeaders([
                'X-Paystack-Signature' => 'invalid_hmac_signature_value',
                'Content-Type' => 'application/json',
            ])
            ->postJson('/api/webhooks/paystack', json_decode($payload, true));

        $response->assertStatus(401)
            ->assertJson([
                'success' => false,
                'message' => 'Invalid webhook signature.',
            ]);

        $this->assertSame(1, SecurityEvent::query()->count());
        $event = SecurityEvent::query()->firstOrFail();

        $this->assertSame(SecurityEvent::EVENT_PAYSTACK_INVALID_SIGNATURE, $event->event_type);
        $this->assertSame(SecurityEvent::SEVERITY_WARNING, $event->severity);
        $this->assertSame('41.203.72.x', $event->source_ip);
        $this->assertTrue((bool) ($event->metadata['header_present'] ?? false));
        $this->assertArrayNotHasKey('signature', $event->metadata ?? []);
        $this->assertArrayNotHasKey('payload', $event->metadata ?? []);

        // Repeated invalid webhook from same IP within 60s is deduped.
        $this->withServerVariables(['REMOTE_ADDR' => '41.203.72.19'])
            ->withHeaders(['X-Paystack-Signature' => 'another_bad_sig'])
            ->postJson('/api/webhooks/paystack', ['event' => 'charge.success'])
            ->assertStatus(401);

        $this->assertSame(1, SecurityEvent::query()->count());
    }

    public function test_monitoring_storage_failure_never_interrupts_pin_lockout_or_webhook(): void
    {
        // Simulate missing/broken security_events storage.
        Schema::dropIfExists('security_events');

        $user = $this->createCustomerWithPin('4829');
        $pinService = app(TransactionPinService::class);

        for ($i = 1; $i <= 5; $i++) {
            $resp = $pinService->verifyForUser($user, '9999');
        }

        $this->assertNotNull($resp);
        $this->assertSame(429, $resp->getStatusCode());

        $webhookResp = $this->withHeaders([
            'X-Paystack-Signature' => 'bad_signature',
        ])->postJson('/api/webhooks/paystack', ['event' => 'charge.success']);

        $webhookResp->assertStatus(401)
            ->assertJson([
                'success' => false,
                'message' => 'Invalid webhook signature.',
            ]);
    }
}
