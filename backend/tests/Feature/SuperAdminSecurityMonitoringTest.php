<?php

namespace Tests\Feature;

use App\Models\SecurityEvent;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SuperAdminSecurityMonitoringTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));
    }

    private function createUserWithRole(string $role): User
    {
        $suffix = Str::lower(Str::random(8));

        return User::create([
            'full_name' => ucfirst($role) . ' Test User',
            'email' => "{$role}-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => $role,
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_unauthenticated_access_is_denied(): void
    {
        $this->getJson('/api/v1/admin/monitoring/security')
            ->assertStatus(401);
    }

    public function test_ordinary_admin_and_customer_access_are_denied(): void
    {
        $admin = $this->createUserWithRole('admin');
        Sanctum::actingAs($admin);
        $this->getJson('/api/v1/admin/monitoring/security')
            ->assertStatus(403);

        $customer = $this->createUserWithRole('customer');
        Sanctum::actingAs($customer);
        $this->getJson('/api/v1/admin/monitoring/security')
            ->assertStatus(403);
    }

    public function test_super_admin_receives_accurate_24h_counts_filters_and_pagination(): void
    {
        $superAdmin = $this->createUserWithRole('super_admin');
        $customer = $this->createUserWithRole('customer');

        // 3 recent events (within 24h)
        SecurityEvent::create([
            'event_type' => SecurityEvent::EVENT_PIN_LOCKOUT,
            'severity' => SecurityEvent::SEVERITY_WARNING,
            'actor_user_id' => (string) $customer->id,
            'target_user_id' => (string) $customer->id,
            'source_ip' => '102.89.10.x',
            'metadata' => ['attempts' => 5],
            'created_at' => now()->subHours(3),
        ]);

        SecurityEvent::create([
            'event_type' => SecurityEvent::EVENT_PAYSTACK_INVALID_SIGNATURE,
            'severity' => SecurityEvent::SEVERITY_WARNING,
            'source_ip' => '41.203.72.x',
            'metadata' => ['header_present' => true],
            'created_at' => now()->subHours(2),
        ]);

        SecurityEvent::create([
            'event_type' => 'auth.suspicious_activity',
            'severity' => SecurityEvent::SEVERITY_CRITICAL,
            'actor_user_id' => (string) $customer->id,
            'source_ip' => '197.210.1.x',
            'metadata' => ['reason' => 'burst_failures'],
            'created_at' => now()->subMinutes(15),
        ]);

        // 1 older event (>24h ago) should NOT be included in 24h summary counts
        SecurityEvent::create([
            'event_type' => SecurityEvent::EVENT_PIN_LOCKOUT,
            'severity' => SecurityEvent::SEVERITY_INFO,
            'source_ip' => '10.0.0.x',
            'metadata' => ['note' => 'historical'],
            'created_at' => now()->subHours(30),
        ]);

        Sanctum::actingAs($superAdmin);

        $response = $this->getJson('/api/v1/admin/monitoring/security?per_page=2&page=1');

        $response->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => [
                    'summary' => [
                        'window_hours' => 24,
                        'total_last_24h' => 3,
                        'by_severity' => [
                            'info' => 0,
                            'warning' => 2,
                            'critical' => 1,
                        ],
                    ],
                    'pagination' => [
                        'current_page' => 1,
                        'per_page' => 2,
                        'total' => 4,
                        'last_page' => 2,
                    ],
                ],
            ]);

        $data = $response->json('data');
        $this->assertCount(2, $data['items']);
        // Newest first
        $this->assertSame('auth.suspicious_activity', $data['items'][0]['event_type']);
        $this->assertSame(SecurityEvent::EVENT_PAYSTACK_INVALID_SIGNATURE, $data['items'][1]['event_type']);

        // Available filters
        $this->assertSame(['info', 'warning', 'critical'], $data['filters']['severities']);
        $this->assertContains(SecurityEvent::EVENT_PIN_LOCKOUT, $data['filters']['event_types']);
        $this->assertContains(SecurityEvent::EVENT_PAYSTACK_INVALID_SIGNATURE, $data['filters']['event_types']);
        $this->assertContains('auth.suspicious_activity', $data['filters']['event_types']);

        // Page 2
        $page2 = $this->getJson('/api/v1/admin/monitoring/security?per_page=2&page=2')
            ->assertStatus(200);
        $this->assertCount(2, $page2->json('data.items'));
        $this->assertSame(SecurityEvent::EVENT_PIN_LOCKOUT, $page2->json('data.items.0.event_type'));

        // Filter by severity
        $filtered = $this->getJson('/api/v1/admin/monitoring/security?severity=critical')
            ->assertStatus(200);
        $this->assertCount(1, $filtered->json('data.items'));
        $this->assertSame('auth.suspicious_activity', $filtered->json('data.items.0.event_type'));

        // Invalid filter validation
        $this->getJson('/api/v1/admin/monitoring/security?severity=invalid_level&per_page=500')
            ->assertStatus(422);
    }

    public function test_sensitive_metadata_is_never_exposed_in_api_response(): void
    {
        $superAdmin = $this->createUserWithRole('super_admin');

        // Insert raw row bypassing SecurityEventService to test controller defense-in-depth sanitization.
        DB::table('security_events')->insert([
            'id' => (string) Str::uuid(),
            'event_type' => 'auth.test_leak_guard',
            'severity' => SecurityEvent::SEVERITY_WARNING,
            'source_ip' => '192.168.1.x',
            'metadata' => json_encode([
                'safe_note' => 'kept',
                'password' => 'do_not_expose',
                'transaction_pin' => '1234',
                'otp_code' => '654321',
                'access_token' => 'tok_secret',
                'webhook_secret' => 'whsec_secret',
                'signature' => 'sig_secret',
            ], JSON_THROW_ON_ERROR),
            'created_at' => now(),
        ]);

        Sanctum::actingAs($superAdmin);

        $response = $this->getJson('/api/v1/admin/monitoring/security')
            ->assertStatus(200);

        $metadata = $response->json('data.items.0.metadata');
        $this->assertSame(['safe_note' => 'kept'], $metadata);
    }
}
