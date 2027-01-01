<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SuperAdminUserManagementTest extends TestCase
{
    use RefreshDatabase;

    private function createUser(string $role, string $status = 'Active'): User
    {
        $suffix = Str::lower(Str::random(8));

        return User::create([
            'full_name' => ucfirst($role) . ' ' . $suffix,
            'email' => "{$role}-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => $role,
            'status' => $status,
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_non_super_admins_cannot_access_all_users_or_update_user_roles(): void
    {
        $target = $this->createUser('customer');

        foreach (['admin', 'reseller', 'customer'] as $role) {
            Sanctum::actingAs($this->createUser($role));

            $this->getJson('/api/v1/admin/all-users')->assertStatus(403);
            $this->patchJson("/api/v1/admin/all-users/{$target->id}/role", [
                'role' => 'admin',
                'reason' => 'Unauthorized promotion attempt',
            ])->assertStatus(403);
        }
    }

    public function test_super_admin_can_list_all_users_promote_demote_with_audit_log_and_cannot_self_demote(): void
    {
        $superAdmin = $this->createUser('super_admin');
        $customer = $this->createUser('customer');
        $reseller = $this->createUser('reseller');
        $admin = $this->createUser('admin');

        $customer->createToken('customer-device');
        $this->assertSame(1, $customer->tokens()->count());

        Sanctum::actingAs($superAdmin);

        // 1. Lists all 4 roles and supports role filter.
        $listRes = $this->getJson('/api/v1/admin/all-users?per_page=50');
        $listRes->assertStatus(200)
            ->assertJsonPath('data.summary.total', 4)
            ->assertJsonPath('data.summary.customers', 1)
            ->assertJsonPath('data.summary.resellers', 1)
            ->assertJsonPath('data.summary.admins', 1)
            ->assertJsonPath('data.summary.super_admins', 1);

        $this->getJson('/api/v1/admin/all-users?role=reseller')
            ->assertStatus(200)
            ->assertJsonCount(1, 'data.items')
            ->assertJsonPath('data.items.0.id', $reseller->id);

        // 2. Self-demotion / self-role-change is forbidden.
        $this->patchJson("/api/v1/admin/all-users/{$superAdmin->id}/role", [
            'role' => 'admin',
            'reason' => 'Attempting self demotion',
        ])->assertStatus(403)
            ->assertJsonPath('reason', 'self_role_change_forbidden');

        // 3. Audit reason is required (>= 8 chars).
        $this->patchJson("/api/v1/admin/all-users/{$customer->id}/role", [
            'role' => 'admin',
            'reason' => 'short',
        ])->assertStatus(422);

        // 4. Promote customer -> admin records AuditLog and revokes Sanctum tokens.
        $this->patchJson("/api/v1/admin/all-users/{$customer->id}/role", [
            'role' => 'admin',
            'reason' => 'Approved operations administrator onboarding',
        ])->assertStatus(200)
            ->assertJsonPath('data.user.role', 'admin')
            ->assertJsonPath('data.changed', true)
            ->assertJsonPath('data.audit_logged', true);

        $customer->refresh();
        $this->assertSame('admin', $customer->role);
        $this->assertSame(0, $customer->tokens()->count());

        $audit = AuditLog::query()
            ->where('action', 'admin.user.role_updated')
            ->where('entity_id', $customer->id)
            ->first();
        $this->assertNotNull($audit);
        $this->assertSame('customer', $audit->old_values['role'] ?? null);
        $this->assertSame('admin', $audit->new_values['role'] ?? null);

        // 5. Super admin can suspend and re-activate an admin user.
        $this->patchJson("/api/v1/admin/users/{$admin->id}/status", [
            'status' => 'Suspended',
            'reason' => 'Temporary suspension for review',
        ])->assertStatus(200)
            ->assertJsonPath('data.user.status', 'Suspended');

        $this->patchJson("/api/v1/admin/users/{$admin->id}/status", [
            'status' => 'Active',
            'reason' => 'Review complete',
        ])->assertStatus(200)
            ->assertJsonPath('data.user.status', 'Active');

        // 6. Super admin can correct a user's details (including email) with audit log.
        $this->patchJson("/api/v1/admin/all-users/{$customer->id}", [
            'full_name' => 'Corrected Customer Name',
            'email' => 'corrected-cust@danmusa.test',
            'phone' => '08099998888',
            'state' => 'Kano',
            'reason' => 'Customer requested correction of registration typo',
        ])->assertStatus(200)
            ->assertJsonPath('data.user.full_name', 'Corrected Customer Name')
            ->assertJsonPath('data.user.email', 'corrected-cust@danmusa.test')
            ->assertJsonPath('data.changed', true);

        $this->assertDatabaseHas('audit_logs', [
            'action' => 'admin.user.details_updated',
            'entity_id' => $customer->id,
        ]);
    }
}
