<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\ResellerProfile;
use App\Models\User;
use App\Models\Wallet;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class AdminAccountManagementTest extends TestCase
{
    use RefreshDatabase;

    private function createUserWithWallet(array $overrides = [], int $balanceKobo = 0): User
    {
        $user = User::create(array_merge([
            'full_name' => 'Test User',
            'email' => 'user-' . Str::random(6) . '@example.com',
            'phone' => '0803' . random_int(1000000, 9999999),
            'password' => 'Password123',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ], $overrides));

        Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => $balanceKobo,
            'ledger_balance_kobo' => $balanceKobo,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        return $user;
    }

    public function test_unauthenticated_requests_receive_401(): void
    {
        $id = (string) Str::uuid();

        $this->patchJson("/api/v1/admin/users/{$id}/status", ['status' => 'Suspended'])
            ->assertStatus(401);

        $this->patchJson("/api/v1/admin/resellers/{$id}/tier", ['reseller_level' => 'Agent'])
            ->assertStatus(401);
    }

    public function test_customer_and_reseller_receive_403(): void
    {
        $customer = $this->createUserWithWallet(['role' => 'customer']);
        $reseller = $this->createUserWithWallet(['role' => 'reseller']);
        $target = $this->createUserWithWallet(['role' => 'customer']);

        $customerToken = $customer->createToken('test')->plainTextToken;
        $resellerToken = $reseller->createToken('test')->plainTextToken;

        $this->withToken($customerToken)
            ->withHeaders(['X-User-Role' => 'admin'])
            ->patchJson("/api/v1/admin/users/{$target->id}/status", ['status' => 'Suspended'])
            ->assertStatus(403)
            ->assertJsonPath('reason', 'admin_role_required');

        $this->withToken($resellerToken)
            ->patchJson("/api/v1/admin/users/{$target->id}/status", ['status' => 'Suspended'])
            ->assertStatus(403)
            ->assertJsonPath('reason', 'admin_role_required');

        $this->withToken($resellerToken)
            ->patchJson("/api/v1/admin/resellers/{$reseller->id}/tier", ['reseller_level' => 'Enterprise'])
            ->assertStatus(403)
            ->assertJsonPath('reason', 'admin_role_required');
    }

    public function test_admin_can_suspend_and_activate_customer_with_token_revocation_and_audit_log(): void
    {
        $admin = $this->createUserWithWallet(['role' => 'admin']);
        $adminToken = $admin->createToken('admin')->plainTextToken;

        $customer = $this->createUserWithWallet(['role' => 'customer', 'status' => 'Active'], 50000);
        $customer->createToken('mobile')->plainTextToken;
        $this->assertSame(1, $customer->tokens()->count());

        // Suspend customer
        $suspendRes = $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/users/{$customer->id}/status", [
                'status' => 'Suspended',
                'reason' => 'Compliance review requested',
            ])
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.changed', true)
            ->assertJsonPath('data.audit_logged', true)
            ->assertJsonPath('data.user.status', 'Suspended')
            ->assertJsonPath('data.user.wallet.available_balance_kobo', 50000);

        $this->assertArrayNotHasKey('password', $suspendRes->json('data.user'));
        $this->assertSame('Suspended', $customer->fresh()->status);
        $this->assertSame(0, $customer->tokens()->count());

        $suspendLog = AuditLog::query()
            ->where('entity_id', $customer->id)
            ->where('action', 'admin.user.status_updated')
            ->first();

        $this->assertNotNull($suspendLog);
        $this->assertSame($admin->id, $suspendLog->actor_id);
        $this->assertSame('user', $suspendLog->entity_type);
        $this->assertSame('Active', $suspendLog->old_values['status']);
        $this->assertSame('Suspended', $suspendLog->new_values['status']);
        $this->assertSame('Compliance review requested', $suspendLog->new_values['reason']);
        $this->assertNotNull($suspendLog->created_at);

        // Activate customer
        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/users/{$customer->id}/status", [
                'status' => 'Active',
                'reason' => 'Verification completed',
            ])
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.changed', true)
            ->assertJsonPath('data.audit_logged', true)
            ->assertJsonPath('data.user.status', 'Active');

        $this->assertSame('Active', $customer->fresh()->status);
        $this->assertSame(2, AuditLog::query()->where('entity_id', $customer->id)->count());
    }

    public function test_admin_can_manage_reseller_status_and_tier_with_audit_logs(): void
    {
        $admin = $this->createUserWithWallet(['role' => 'admin']);
        $adminToken = $admin->createToken('admin')->plainTextToken;

        $reseller = $this->createUserWithWallet(['role' => 'reseller', 'status' => 'Active']);
        ResellerProfile::create([
            'user_id' => $reseller->id,
            'reseller_level' => 'Standard',
            'business_name' => 'Danmusa Partner Hub',
            'api_access_enabled' => false,
        ]);

        // Update tier Standard -> Premium Agent
        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/resellers/{$reseller->id}/tier", [
                'reseller_level' => 'Premium Agent',
                'reason' => 'Volume milestone reached',
            ])
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.changed', true)
            ->assertJsonPath('data.audit_logged', true)
            ->assertJsonPath('data.user.reseller_profile.reseller_level', 'Premium Agent')
            ->assertJsonPath('data.user.reseller_profile.business_name', 'Danmusa Partner Hub');

        $tierLog = AuditLog::query()
            ->where('entity_id', $reseller->id)
            ->where('action', 'admin.reseller.tier_updated')
            ->first();

        $this->assertNotNull($tierLog);
        $this->assertSame($admin->id, $tierLog->actor_id);
        $this->assertSame('Standard', $tierLog->old_values['reseller_level']);
        $this->assertSame('Premium Agent', $tierLog->new_values['reseller_level']);
        $this->assertSame('Volume milestone reached', $tierLog->new_values['reason']);

        // Suspend reseller via status endpoint
        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/users/{$reseller->id}/status", [
                'status' => 'Suspended',
            ])
            ->assertOk()
            ->assertJsonPath('data.user.status', 'Suspended')
            ->assertJsonPath('data.user.reseller_profile.reseller_level', 'Premium Agent');

        // Reseller without existing profile gets profile created with null business_name (not fabricated)
        $resellerNoProfile = $this->createUserWithWallet(['role' => 'reseller', 'status' => 'Active']);
        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/resellers/{$resellerNoProfile->id}/tier", [
                'reseller_level' => 'Enterprise',
            ])
            ->assertOk()
            ->assertJsonPath('data.user.reseller_profile.reseller_level', 'Enterprise')
            ->assertJsonPath('data.user.reseller_profile.business_name', null);
    }

    public function test_invalid_statuses_tiers_and_non_reseller_tier_updates_are_rejected(): void
    {
        $admin = $this->createUserWithWallet(['role' => 'admin']);
        $adminToken = $admin->createToken('admin')->plainTextToken;

        $customer = $this->createUserWithWallet(['role' => 'customer']);
        $reseller = $this->createUserWithWallet(['role' => 'reseller']);

        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/users/{$customer->id}/status", ['status' => 'Deleted'])
            ->assertStatus(422);

        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/users/{$customer->id}/status", ['status' => 'Pending Verification'])
            ->assertStatus(422);

        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/resellers/{$reseller->id}/tier", ['reseller_level' => 'VIP'])
            ->assertStatus(422);

        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/resellers/{$customer->id}/tier", ['reseller_level' => 'Agent'])
            ->assertStatus(422);

        $this->withToken($adminToken)
            ->patchJson('/api/v1/admin/users/not-a-uuid/status', ['status' => 'Suspended'])
            ->assertStatus(422);

        $this->assertSame(0, AuditLog::query()->count());
    }

    public function test_administrator_accounts_cannot_be_modified_or_self_disabled(): void
    {
        $admin = $this->createUserWithWallet(['role' => 'admin', 'status' => 'Active']);
        $otherAdmin = $this->createUserWithWallet(['role' => 'admin', 'status' => 'Active']);
        $adminToken = $admin->createToken('admin')->plainTextToken;

        // Self-modification blocked
        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/users/{$admin->id}/status", ['status' => 'Suspended'])
            ->assertStatus(403)
            ->assertJsonPath('reason', 'self_modification_forbidden');

        // Other admin account protected
        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/users/{$otherAdmin->id}/status", ['status' => 'Suspended'])
            ->assertStatus(403)
            ->assertJsonPath('reason', 'admin_account_protected');

        $this->withToken($adminToken)
            ->patchJson("/api/v1/admin/resellers/{$otherAdmin->id}/tier", ['reseller_level' => 'Enterprise'])
            ->assertStatus(403)
            ->assertJsonPath('reason', 'admin_account_protected');

        $this->assertSame('Active', $admin->fresh()->status);
        $this->assertSame('Active', $otherAdmin->fresh()->status);
        $this->assertSame(0, AuditLog::query()->count());
    }
}
