<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\IpBlock;
use App\Models\SecurityEvent;
use App\Models\User;
use App\Services\Security\IpBlockService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SuperAdminIpMonitoringTest extends TestCase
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
            'full_name' => ucfirst($role) . ' IP User',
            'email' => "{$role}-ip-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => $role,
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_unauthenticated_ordinary_admin_and_customer_access_are_denied(): void
    {
        $this->getJson('/api/v1/admin/monitoring/ips')->assertStatus(401);
        $this->postJson('/api/v1/admin/monitoring/ips/block', [])->assertStatus(401);
        $this->postJson('/api/v1/admin/monitoring/ips/' . Str::uuid() . '/unblock')->assertStatus(401);

        foreach (['admin', 'customer'] as $role) {
            Sanctum::actingAs($this->createUserWithRole($role));
            $this->getJson('/api/v1/admin/monitoring/ips')->assertStatus(403);
            $this->postJson('/api/v1/admin/monitoring/ips/block', [])->assertStatus(403);
            $this->postJson('/api/v1/admin/monitoring/ips/' . Str::uuid() . '/unblock')->assertStatus(403);
        }
    }

    public function test_block_validation_self_ip_rejection_and_duplicate_prevention(): void
    {
        $superAdmin = $this->createUserWithRole('super_admin');
        Sanctum::actingAs($superAdmin);

        // Self-IP blocking rejected with 422
        $this->withServerVariables(['REMOTE_ADDR' => '102.89.10.50'])
            ->postJson('/api/v1/admin/monitoring/ips/block', [
                'ip_address' => '102.89.10.50',
                'block_type' => 'temporary',
                'duration_minutes' => 30,
                'reason' => 'Self-lockout test',
            ])
            ->assertStatus(422);

        // Subnet/CIDR and invalid IPs rejected
        $this->postJson('/api/v1/admin/monitoring/ips/block', [
            'ip_address' => '192.168.1.0/24',
            'block_type' => 'temporary',
            'duration_minutes' => 30,
            'reason' => 'Subnet test',
        ])->assertStatus(422);

        // Temporary duration bounds (<15 or >1440) rejected
        $this->postJson('/api/v1/admin/monitoring/ips/block', [
            'ip_address' => '41.203.72.88',
            'block_type' => 'temporary',
            'duration_minutes' => 5,
            'reason' => 'Too short duration',
        ])->assertStatus(422);

        $this->postJson('/api/v1/admin/monitoring/ips/block', [
            'ip_address' => '41.203.72.88',
            'block_type' => 'temporary',
            'duration_minutes' => 2000,
            'reason' => 'Too long duration',
        ])->assertStatus(422);

        // Permanent block requires confirm_permanent = true
        $this->postJson('/api/v1/admin/monitoring/ips/block', [
            'ip_address' => '41.203.72.88',
            'block_type' => 'permanent',
            'reason' => 'Unconfirmed permanent block',
        ])->assertStatus(422);

        // Valid IPv6 temporary block succeeds (201) without exposing exact IP
        $createResp = $this->withServerVariables(['REMOTE_ADDR' => '102.89.10.50'])
            ->postJson('/api/v1/admin/monitoring/ips/block', [
                'ip_address' => '2001:0DB8:0000:0000:0000:0000:0000:0099',
                'block_type' => 'temporary',
                'duration_minutes' => 60,
                'reason' => 'Repeated invalid probes',
            ])
            ->assertStatus(201);

        $this->assertStringNotContainsString('0099', (string) $createResp->getContent());
        $this->assertSame('2001:0db8:0000:xxxx::', $createResp->json('data.ip_masked'));

        // Duplicate active block rejected (422)
        $this->withServerVariables(['REMOTE_ADDR' => '102.89.10.50'])
            ->postJson('/api/v1/admin/monitoring/ips/block', [
                'ip_address' => '2001:db8::99',
                'block_type' => 'temporary',
                'duration_minutes' => 30,
                'reason' => 'Duplicate normalized IPv6',
            ])
            ->assertStatus(422);
    }

    public function test_creates_permanent_block_unblocks_manually_and_records_audit_and_security_events(): void
    {
        $superAdmin = $this->createUserWithRole('super_admin');
        Sanctum::actingAs($superAdmin);

        $resp = $this->withServerVariables(['REMOTE_ADDR' => '102.89.10.50'])
            ->postJson('/api/v1/admin/monitoring/ips/block', [
                'ip_address' => '41.203.72.91',
                'block_type' => 'permanent',
                'reason' => 'Confirmed automated credential stuffing',
                'confirm_permanent' => true,
            ])
            ->assertStatus(201);

        $blockId = (string) $resp->json('data.id');
        $this->assertSame('41.203.72.x', $resp->json('data.ip_masked'));
        $this->assertStringNotContainsString('41.203.72.91', (string) $resp->getContent());

        $this->assertNotNull(
            AuditLog::query()->where('action', SecurityEvent::EVENT_IP_BLOCKED)->where('entity_id', $blockId)->first()
        );
        $this->assertNotNull(
            SecurityEvent::query()->where('event_type', SecurityEvent::EVENT_IP_BLOCKED)->first()
        );

        // Invalid UUID -> 422, missing -> 404
        $this->postJson('/api/v1/admin/monitoring/ips/bad-id/unblock')->assertStatus(422);
        $this->postJson('/api/v1/admin/monitoring/ips/' . Str::uuid() . '/unblock')->assertStatus(404);

        // Manual unblock -> 200
        $unblockResp = $this->withServerVariables(['REMOTE_ADDR' => '102.89.10.50'])
            ->postJson("/api/v1/admin/monitoring/ips/{$blockId}/unblock")
            ->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => [
                    'id' => $blockId,
                    'status' => 'unblocked',
                ],
            ]);

        $this->assertStringNotContainsString('41.203.72.91', (string) $unblockResp->getContent());
        $this->assertFalse(app(IpBlockService::class)->isBlocked('41.203.72.91'));

        $this->assertNotNull(
            AuditLog::query()->where('action', SecurityEvent::EVENT_IP_UNBLOCKED)->where('entity_id', $blockId)->first()
        );
        $this->assertNotNull(
            SecurityEvent::query()->where('event_type', SecurityEvent::EVENT_IP_UNBLOCKED)->first()
        );

        // Already unblocked -> 422
        $this->postJson("/api/v1/admin/monitoring/ips/{$blockId}/unblock")->assertStatus(422);
    }

    public function test_monitoring_index_supports_pagination_filters_and_never_exposes_exact_ips(): void
    {
        $superAdmin = $this->createUserWithRole('super_admin');
        $service = app(IpBlockService::class);

        $service->blockTemporary('41.203.72.101', 60, 'Active block', (string) $superAdmin->id);
        $expired = $service->blockTemporary('41.203.72.102', 60, 'Expired block', (string) $superAdmin->id);
        $expired->update(['expires_at' => now()->subMinute()]);
        $unblocked = $service->blockTemporary('41.203.72.103', 60, 'Unblocked record', (string) $superAdmin->id);
        $service->unblockById((string) $unblocked->id, (string) $superAdmin->id);

        SecurityEvent::create([
            'event_type' => SecurityEvent::EVENT_PAYSTACK_INVALID_SIGNATURE,
            'severity' => SecurityEvent::SEVERITY_WARNING,
            'source_ip' => '41.203.72.x',
            'created_at' => now()->subMinutes(10),
        ]);

        Sanctum::actingAs($superAdmin);

        $allResp = $this->getJson('/api/v1/admin/monitoring/ips?per_page=2&page=1')
            ->assertStatus(200);

        $rawAll = (string) $allResp->getContent();
        $this->assertStringNotContainsString('41.203.72.101', $rawAll);
        $this->assertStringNotContainsString('41.203.72.102', $rawAll);
        $this->assertStringNotContainsString('41.203.72.103', $rawAll);
        $this->assertCount(2, $allResp->json('data.items'));
        $this->assertSame(3, $allResp->json('data.pagination.total'));
        $this->assertSame('41.203.72.x', $allResp->json('data.suspicious_activity_24h.0.ip_masked'));

        $activeOnly = $this->getJson('/api/v1/admin/monitoring/ips?status=active')->assertStatus(200);
        $this->assertCount(1, $activeOnly->json('data.items'));
        $this->assertSame('active', $activeOnly->json('data.items.0.status'));

        $expiredOnly = $this->getJson('/api/v1/admin/monitoring/ips?status=expired')->assertStatus(200);
        $this->assertCount(1, $expiredOnly->json('data.items'));
        $this->assertSame('expired', $expiredOnly->json('data.items.0.status'));

        $unblockedOnly = $this->getJson('/api/v1/admin/monitoring/ips?status=unblocked')->assertStatus(200);
        $this->assertCount(1, $unblockedOnly->json('data.items'));
        $this->assertSame('unblocked', $unblockedOnly->json('data.items.0.status'));
    }

    public function test_emergency_artisan_command_unblocks_ip_and_validates_input(): void
    {
        $service = app(IpBlockService::class);
        $service->blockTemporary('197.210.88.77', 60, 'Emergency CLI test');
        $this->assertTrue($service->isBlocked('197.210.88.77'));

        $this->artisan('danmusa:ip-unblock', ['ip' => '197.210.88.77'])
            ->assertExitCode(0);

        $this->assertFalse($service->isBlocked('197.210.88.77'));

        // Re-running when no active block exists returns failure exit code
        $this->artisan('danmusa:ip-unblock', ['ip' => '197.210.88.77'])
            ->assertExitCode(1);

        // Invalid IP returns failure exit code
        $this->artisan('danmusa:ip-unblock', ['ip' => '192.168.1.0/24'])
            ->assertExitCode(1);
    }
}
