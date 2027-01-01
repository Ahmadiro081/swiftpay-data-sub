<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\Wallet;
use App\Services\Security\IpBlockService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use RuntimeException;
use Tests\TestCase;

class BlockSuspiciousIpMiddlewareTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));
    }

    private function createCustomer(): User
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => 'Middleware Test Customer',
            'email' => "mw-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        Wallet::create([
            'user_id' => $user->id,
            'available_balance_kobo' => 50000,
            'ledger_balance_kobo' => 50000,
        ]);

        return $user;
    }

    public function test_unblocked_ip_can_access_public_and_authenticated_api_endpoints(): void
    {
        $user = $this->createCustomer();

        $this->withServerVariables(['REMOTE_ADDR' => '102.89.10.20'])
            ->postJson('/api/v1/auth/login', [
                'identifier' => $user->email,
                'password' => 'Str0ngPass!23',
            ])
            ->assertStatus(200)
            ->assertJson(['success' => true]);

        Sanctum::actingAs($user);
        $this->withServerVariables(['REMOTE_ADDR' => '102.89.10.20'])
            ->getJson('/api/v1/wallet')
            ->assertStatus(200);
    }

    public function test_temporarily_and_permanently_blocked_ips_receive_neutral_403(): void
    {
        $service = app(IpBlockService::class);
        $admin = $this->createCustomer();
        $admin->update(['role' => 'super_admin']);

        $tempBlock = $service->blockTemporary(
            '41.203.72.10',
            30,
            'Internal secret reason: brute force',
            (string) $admin->id
        );
        $service->blockPermanent('41.203.72.11', 'Permanent automated probe', (string) $admin->id);

        foreach (['41.203.72.10', '41.203.72.11'] as $blockedIp) {
            $resp = $this->withServerVariables(['REMOTE_ADDR' => $blockedIp])
                ->postJson('/api/v1/auth/login', [
                    'identifier' => 'any@example.com',
                    'password' => 'WrongPass',
                ]);

            $resp->assertStatus(403)
                ->assertExactJson([
                    'success' => false,
                    'message' => 'Access temporarily restricted.',
                ]);

            $body = (string) $resp->getContent();
            $this->assertStringNotContainsString('Internal secret reason', $body);
            $this->assertStringNotContainsString((string) $admin->id, $body);
            $this->assertStringNotContainsString((string) $tempBlock->id, $body);
            $this->assertStringNotContainsString($blockedIp, $body);
        }

        // Customer-facing authenticated routes also reject blocked IP.
        $customer = $this->createCustomer();
        Sanctum::actingAs($customer);
        $this->withServerVariables(['REMOTE_ADDR' => '41.203.72.10'])
            ->getJson('/api/v1/wallet')
            ->assertStatus(403)
            ->assertExactJson([
                'success' => false,
                'message' => 'Access temporarily restricted.',
            ]);
    }

    public function test_expired_and_manually_unblocked_ips_are_allowed_again(): void
    {
        $service = app(IpBlockService::class);
        $user = $this->createCustomer();
        Sanctum::actingAs($user);

        // Expired block
        $expired = $service->blockTemporary('197.210.22.1', 15, 'Short block');
        $this->withServerVariables(['REMOTE_ADDR' => '197.210.22.1'])
            ->getJson('/api/v1/wallet')
            ->assertStatus(403);

        $expired->update(['expires_at' => now()->subSecond()]);
        $service->invalidateCache('197.210.22.1');

        $this->withServerVariables(['REMOTE_ADDR' => '197.210.22.1'])
            ->getJson('/api/v1/wallet')
            ->assertStatus(200);

        // Manual unblock
        $service->blockTemporary('197.210.22.2', 60, 'Manual test block');
        $this->withServerVariables(['REMOTE_ADDR' => '197.210.22.2'])
            ->getJson('/api/v1/wallet')
            ->assertStatus(403);

        $service->unblockIp('197.210.22.2');
        $this->withServerVariables(['REMOTE_ADDR' => '197.210.22.2'])
            ->getJson('/api/v1/wallet')
            ->assertStatus(200);
    }

    public function test_webhooks_and_health_checks_remain_accessible_even_if_ip_is_blocked(): void
    {
        $service = app(IpBlockService::class);
        $service->blockTemporary('52.31.139.75', 60, 'Test block');

        // Health check /up remains 200
        $this->withServerVariables(['REMOTE_ADDR' => '52.31.139.75'])
            ->get('/up')
            ->assertStatus(200);

        // /api/v1/platform/status remains 200
        $this->withServerVariables(['REMOTE_ADDR' => '52.31.139.75'])
            ->getJson('/api/v1/platform/status')
            ->assertStatus(200);

        // Paystack webhook reaches signature verification (401), not IP-blocked (403)
        $this->withServerVariables(['REMOTE_ADDR' => '52.31.139.75'])
            ->postJson('/api/webhooks/paystack', ['event' => 'charge.success'])
            ->assertStatus(401);
    }

    public function test_ipv6_addresses_are_enforced_accurately(): void
    {
        $service = app(IpBlockService::class);
        $service->blockTemporary('2001:db8::5', 30, 'IPv6 probe');

        $user = $this->createCustomer();
        Sanctum::actingAs($user);

        // Unnormalized equivalent IPv6 is also blocked
        $this->withServerVariables(['REMOTE_ADDR' => '2001:0DB8:0000:0000:0000:0000:0000:0005'])
            ->getJson('/api/v1/wallet')
            ->assertStatus(403);

        // Different IPv6 is allowed
        $this->withServerVariables(['REMOTE_ADDR' => '2001:db8::6'])
            ->getJson('/api/v1/wallet')
            ->assertStatus(200);
    }

    public function test_monitoring_storage_or_service_failure_fails_open_safely(): void
    {
        Schema::dropIfExists('ip_blocks');

        $user = $this->createCustomer();
        Sanctum::actingAs($user);

        $this->withServerVariables(['REMOTE_ADDR' => '102.89.10.30'])
            ->getJson('/api/v1/wallet')
            ->assertStatus(200);

        // Even if IpBlockService throws unexpectedly, middleware fails open cleanly
        $stub = $this->createStub(IpBlockService::class);
        $stub->method('isBlocked')->willThrowException(new RuntimeException('Simulated cache outage'));
        $this->app->instance(IpBlockService::class, $stub);

        $this->withServerVariables(['REMOTE_ADDR' => '102.89.10.30'])
            ->getJson('/api/v1/wallet')
            ->assertStatus(200);
    }

    public function test_existing_auth_and_rate_limiting_remain_functional(): void
    {
        config()->set('services.auth.login_rate_limit_per_minute', 2);
        $user = $this->createCustomer();

        for ($i = 0; $i < 2; $i++) {
            $this->withServerVariables(['REMOTE_ADDR' => '102.89.99.1'])
                ->postJson('/api/v1/auth/login', [
                    'identifier' => $user->email,
                    'password' => 'WrongPass',
                ])
                ->assertStatus(422);
        }

        $this->withServerVariables(['REMOTE_ADDR' => '102.89.99.1'])
            ->postJson('/api/v1/auth/login', [
                'identifier' => $user->email,
                'password' => 'WrongPass',
            ])
            ->assertStatus(429);
    }

    public function test_blocked_ip_cannot_access_general_admin_routes_but_super_admin_can_recover_via_ip_unblock(): void
    {
        $suffix = Str::lower(Str::random(8));
        $superAdmin = User::create([
            'full_name' => 'Super Admin',
            'email' => "superadmin-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => 'super_admin',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $ordinaryAdmin = User::create([
            'full_name' => 'Ordinary Admin',
            'email' => "admin-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => 'admin',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $block = app(IpBlockService::class)->blockTemporary(
            '102.89.55.10',
            30,
            'Accidental admin IP block',
        );

        // Unauthenticated caller from blocked IP cannot access IP recovery endpoints
        $this->withServerVariables(['REMOTE_ADDR' => '102.89.55.10'])
            ->getJson('/api/v1/admin/monitoring/ips')
            ->assertStatus(401);

        // Ordinary admin from blocked IP is blocked on general admin routes and forbidden from recovery
        Sanctum::actingAs($ordinaryAdmin);
        $this->withServerVariables(['REMOTE_ADDR' => '102.89.55.10'])
            ->getJson('/api/v1/admin/transactions')
            ->assertStatus(403);
        $this->withServerVariables(['REMOTE_ADDR' => '102.89.55.10'])
            ->postJson("/api/v1/admin/monitoring/ips/{$block->id}/unblock")
            ->assertStatus(403);

        // Authenticated Super Admin on blocked IP is blocked on general admin routes,
        // but can list and unblock their IP via the recovery endpoints.
        Sanctum::actingAs($superAdmin);
        $this->withServerVariables(['REMOTE_ADDR' => '102.89.55.10'])
            ->getJson('/api/v1/admin/transactions')
            ->assertStatus(403);
        $this->withServerVariables(['REMOTE_ADDR' => '102.89.55.10'])
            ->getJson('/api/v1/admin/service-providers')
            ->assertStatus(403);

        $this->withServerVariables(['REMOTE_ADDR' => '102.89.55.10'])
            ->getJson('/api/v1/admin/monitoring/ips')
            ->assertStatus(200);
        $this->withServerVariables(['REMOTE_ADDR' => '102.89.55.10'])
            ->postJson("/api/v1/admin/monitoring/ips/{$block->id}/unblock", [
                'reason' => 'Recovered accidentally blocked admin IP',
            ])
            ->assertStatus(200);

        // After unblocking, general admin routes are accessible again
        $this->withServerVariables(['REMOTE_ADDR' => '102.89.55.10'])
            ->getJson('/api/v1/admin/transactions')
            ->assertStatus(200);
    }
}
