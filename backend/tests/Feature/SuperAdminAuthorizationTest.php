<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class SuperAdminAuthorizationTest extends TestCase
{
    use RefreshDatabase;

    private function createUser(string $role, string $status = 'Active'): User
    {
        return User::create([
            'full_name' => ucfirst(str_replace('_', ' ', $role)) . ' User',
            'email' => $role . '-' . Str::random(8) . '@example.com',
            'phone' => '0803' . random_int(1000000, 9999999),
            'password' => 'Password123',
            'role' => $role,
            'status' => $status,
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_super_admin_can_access_admin_routes_and_manage_staff_roles_with_audit_logging(): void
    {
        $superAdmin = $this->createUser('super_admin');
        $admin = $this->createUser('admin');
        $token = $superAdmin->createToken('super-admin-test')->plainTextToken;

        $staffResponse = $this->withToken($token)
            ->getJson('/api/v1/admin/staff')
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.pagination.total', 2);
        $this->assertContains(
            'super_admin',
            array_column($staffResponse->json('data.items'), 'role')
        );

        $this->withToken($token)
            ->getJson('/api/v1/admin/deposits')
            ->assertOk()
            ->assertJsonPath('success', true);

        $this->withToken($token)
            ->patchJson("/api/v1/admin/staff/{$admin->id}/role", [
                'role' => 'super_admin',
                'reason' => 'Promoted to support platform governance',
            ])
            ->assertOk()
            ->assertJsonPath('data.changed', true)
            ->assertJsonPath('data.audit_logged', true)
            ->assertJsonPath('data.user.role', 'super_admin');

        $this->assertSame('super_admin', $admin->fresh()->role);
        $this->assertDatabaseHas('audit_logs', [
            'actor_id' => $superAdmin->id,
            'action' => 'admin.staff.role_updated',
            'entity_type' => 'user',
            'entity_id' => $admin->id,
        ]);

        $log = AuditLog::query()->where('entity_id', $admin->id)->firstOrFail();
        $this->assertSame('admin', $log->old_values['role']);
        $this->assertSame('super_admin', $log->new_values['role']);
        $this->assertSame('Promoted to support platform governance', $log->new_values['reason']);
    }

    public function test_ordinary_admin_cannot_manage_staff_or_escalate_roles(): void
    {
        $admin = $this->createUser('admin');
        $target = $this->createUser('admin');
        $customer = $this->createUser('customer');
        $token = $admin->createToken('admin-test')->plainTextToken;

        $this->withToken($token)
            ->getJson('/api/v1/admin/staff')
            ->assertForbidden()
            ->assertJsonPath('reason', 'super_admin_role_required');

        $this->withToken($token)
            ->patchJson("/api/v1/admin/staff/{$target->id}/role", [
                'role' => 'super_admin',
                'reason' => 'Attempted unauthorized role escalation',
            ])
            ->assertForbidden()
            ->assertJsonPath('reason', 'super_admin_role_required');

        $this->withToken($token)
            ->patchJson("/api/v1/admin/staff/{$admin->id}/role", [
                'role' => 'super_admin',
                'reason' => 'Attempted self role escalation',
            ])
            ->assertForbidden()
            ->assertJsonPath('reason', 'super_admin_role_required');

        $this->withToken($token)
            ->patchJson("/api/v1/admin/users/{$customer->id}/status", [
                'status' => 'Active',
                'role' => 'super_admin',
            ])
            ->assertOk();

        $this->assertSame('admin', $target->fresh()->role);
        $this->assertSame('customer', $customer->fresh()->role);
        $this->assertSame(0, AuditLog::query()->count());
    }

    public function test_customer_and_reseller_cannot_access_super_admin_staff_endpoints(): void
    {
        foreach (['customer', 'reseller'] as $role) {
            $user = $this->createUser($role);
            $token = $user->createToken($role . '-test')->plainTextToken;

            $this->withToken($token)
                ->getJson('/api/v1/admin/staff')
                ->assertForbidden()
                ->assertJsonPath('reason', 'admin_role_required');
        }
    }

    public function test_super_admin_cannot_change_own_role(): void
    {
        $superAdmin = $this->createUser('super_admin');
        $superAdminToken = $superAdmin->createToken('super-admin-test')->plainTextToken;

        $this->withToken($superAdminToken)
            ->patchJson("/api/v1/admin/staff/{$superAdmin->id}/role", [
                'role' => 'admin',
                'reason' => 'Attempted self-demotion',
            ])
            ->assertForbidden()
            ->assertJsonPath('reason', 'self_role_change_forbidden');

        $this->assertSame('super_admin', $superAdmin->fresh()->role);
    }

    public function test_staff_role_changes_require_a_nonblank_audit_reason(): void
    {
        $superAdmin = $this->createUser('super_admin');
        $admin = $this->createUser('admin');
        $token = $superAdmin->createToken('super-admin-test')->plainTextToken;

        $this->withToken($token)
            ->patchJson("/api/v1/admin/staff/{$admin->id}/role", [
                'role' => 'super_admin',
                'reason' => '        ',
            ])
            ->assertUnprocessable()
            ->assertJsonPath('success', false);

        $this->assertSame('admin', $admin->fresh()->role);
        $this->assertDatabaseMissing('audit_logs', [
            'action' => 'admin.staff.role_updated',
            'entity_id' => $admin->id,
        ]);
    }

    public function test_suspended_admin_sessions_remain_blocked(): void
    {
        $suspendedAdmin = $this->createUser('admin', 'Suspended');
        $suspendedToken = $suspendedAdmin->createToken('suspended-admin-test')->plainTextToken;

        $this->withToken($suspendedToken)
            ->getJson('/api/v1/admin/deposits')
            ->assertForbidden()
            ->assertJsonPath('reason', 'user_not_eligible');

        $this->assertSame('Suspended', $suspendedAdmin->fresh()->status);
    }

    public function test_suspended_super_admin_sessions_remain_blocked(): void
    {
        $suspendedSuperAdmin = $this->createUser('super_admin', 'Suspended');
        $token = $suspendedSuperAdmin->createToken('suspended-super-admin-test')->plainTextToken;

        $this->withToken($token)
            ->getJson('/api/v1/admin/staff')
            ->assertForbidden()
            ->assertJsonPath('reason', 'user_not_eligible');
    }

    public function test_ordinary_admin_cannot_change_another_administrator_status(): void
    {
        $admin = $this->createUser('admin');
        $target = $this->createUser('admin');
        $adminToken = $admin->createToken('admin-test')->plainTextToken;

        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/users/{$target->id}/status", [
                'status' => 'Suspended',
            ])
            ->assertForbidden()
            ->assertJsonPath('reason', 'admin_account_protected');

        $this->assertSame('Active', $target->fresh()->status);
    }

    public function test_super_admin_can_change_another_administrator_status_with_audit_logging(): void
    {
        $target = $this->createUser('admin');
        $superAdmin = $this->createUser('super_admin');
        $superAdminToken = $superAdmin->createToken('super-admin-test')->plainTextToken;

        $this->withToken($superAdminToken)
            ->patchJson("/api/v1/admin/users/{$target->id}/status", [
                'status' => 'Suspended',
                'reason' => 'Staff account requires a compliance review',
            ])
            ->assertOk()
            ->assertJsonPath('data.user.status', 'Suspended');

        $this->assertSame('Suspended', $target->fresh()->status);
        $this->assertDatabaseHas('audit_logs', [
            'actor_id' => $superAdmin->id,
            'action' => 'admin.user.status_updated',
            'entity_id' => $target->id,
        ]);
    }
}
