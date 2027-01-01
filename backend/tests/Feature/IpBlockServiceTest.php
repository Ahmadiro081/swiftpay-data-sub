<?php

namespace Tests\Feature;

use App\Models\IpBlock;
use App\Models\User;
use App\Services\Security\IpBlockService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use InvalidArgumentException;
use Tests\TestCase;

class IpBlockServiceTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));
    }

    private function createSuperAdmin(): User
    {
        $suffix = Str::lower(Str::random(8));

        return User::create([
            'full_name' => 'IP Security Admin',
            'email' => "ip-admin-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => 'super_admin',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_validates_and_normalizes_ipv4_and_ipv6_and_rejects_invalid_or_subnet_inputs(): void
    {
        $service = app(IpBlockService::class);

        $this->assertTrue($service->isValidIp('41.203.72.19'));
        $this->assertTrue($service->isValidIp('2001:0DB8:0000:0000:0000:0000:0000:0001'));

        $this->assertSame('41.203.72.19', $service->normalizeIp('  41.203.72.19  '));
        $this->assertSame('2001:db8::1', $service->normalizeIp('2001:0DB8:0000:0000:0000:0000:0000:0001'));

        foreach (['', 'not-an-ip', '999.999.1.1', '192.168.1.0/24', '2001:db8::/32'] as $badInput) {
            $this->assertFalse($service->isValidIp($badInput));
            try {
                $service->normalizeIp($badInput);
                $this->fail("Expected InvalidArgumentException for [{$badInput}].");
            } catch (InvalidArgumentException) {
                $this->assertTrue(true);
            }
        }
    }

    public function test_temporary_and_permanent_block_creation_and_active_detection(): void
    {
        $admin = $this->createSuperAdmin();
        $service = app(IpBlockService::class);

        $tempBlock = $service->blockTemporary('102.89.45.12', 30, 'Repeated OTP abuse', (string) $admin->id);
        $this->assertSame('102.89.45.12', $tempBlock->ip_address);
        $this->assertSame('102.89.45.x', $tempBlock->ip_masked);
        $this->assertSame(IpBlock::TYPE_TEMPORARY, $tempBlock->block_type);
        $this->assertNotNull($tempBlock->expires_at);
        $this->assertSame((string) $admin->id, $tempBlock->blocked_by_user_id);

        $permBlock = $service->blockPermanent('2001:0db8::1', 'Persistent automated attack', (string) $admin->id);
        $this->assertSame('2001:db8::1', $permBlock->ip_address);
        $this->assertSame(IpBlock::TYPE_PERMANENT, $permBlock->block_type);
        $this->assertNull($permBlock->expires_at);

        $this->assertTrue($service->isBlocked('102.89.45.12'));
        $this->assertTrue($service->isBlocked('2001:0DB8:0000:0000:0000:0000:0000:0001'));
        $this->assertFalse($service->isBlocked('197.210.1.5'));
    }

    public function test_expired_block_is_not_active(): void
    {
        $service = app(IpBlockService::class);
        $block = $service->blockTemporary('41.203.72.55', 10, 'Short probe block');

        $this->assertTrue($service->isBlocked('41.203.72.55'));

        // Simulate natural expiration
        $block->update(['expires_at' => now()->subSecond()]);
        $service->invalidateCache('41.203.72.55');

        $this->assertFalse($service->isBlocked('41.203.72.55'));
    }

    public function test_manual_unblocking_immediately_invalidates_cache(): void
    {
        $admin = $this->createSuperAdmin();
        $service = app(IpBlockService::class);

        $block = $service->blockTemporary('197.210.55.10', 60, 'Suspicious bursts', (string) $admin->id);

        // Populate cache with blocked = true
        $this->assertTrue($service->isBlocked('197.210.55.10'));

        // Unblock and verify cache is immediately invalidated (no stale block)
        $affected = $service->unblockIp('197.210.55.10', (string) $admin->id);
        $this->assertSame(1, $affected);
        $this->assertFalse($service->isBlocked('197.210.55.10'));

        $block->refresh();
        $this->assertNotNull($block->unblocked_at);
        $this->assertSame((string) $admin->id, $block->unblocked_by_user_id);

        // Also test unblockById + cache invalidation
        $second = $service->blockTemporary('197.210.55.11', 60, 'Second probe', (string) $admin->id);
        $this->assertTrue($service->isBlocked('197.210.55.11'));
        $this->assertTrue($service->unblockById((string) $second->id, (string) $admin->id));
        $this->assertFalse($service->isBlocked('197.210.55.11'));
    }

    public function test_prevents_duplicate_active_blocks_for_same_normalized_ip(): void
    {
        $service = app(IpBlockService::class);

        $service->blockTemporary('2001:0db8:0:0:0:0:0:2', 30, 'Initial block');

        $this->expectException(InvalidArgumentException::class);
        $service->blockTemporary('2001:db8::2', 60, 'Duplicate block');
    }

    public function test_is_blocked_fails_open_safely_when_storage_is_unavailable(): void
    {
        Schema::dropIfExists('ip_blocks');
        $service = app(IpBlockService::class);

        $this->assertFalse($service->isBlocked('102.89.10.10'));
    }
}
