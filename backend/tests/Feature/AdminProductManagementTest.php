<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\User;
use App\Models\VtuProduct;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Tests\TestCase;

class AdminProductManagementTest extends TestCase
{
    use RefreshDatabase {
        refreshDatabase as private traitRefreshDatabase;
    }

    protected function refreshDatabase(): void
    {
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        $this->traitRefreshDatabase();
    }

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

    private function createDataPlan(array $overrides = []): VtuProduct
    {
        return VtuProduct::create(array_merge([
            'code' => 'MTN-SME-' . strtoupper(Str::random(5)),
            'service' => VtuProduct::SERVICE_DATA,
            'network' => 'MTN',
            'provider' => null,
            'environment' => null,
            'provider_code' => 'mtn_' . strtolower(Str::random(6)),
            'name' => 'MTN 1GB SME (30 Days)',
            'category' => 'SME',
            'allowance_label' => '1GB',
            'validity_days' => 30,
            'provider_cost_kobo' => 45000,
            'customer_price_kobo' => 55000,
            'reseller_price_kobo' => 52000,
            'agent_price_kobo' => 50000,
            'premium_price_kobo' => 48000,
            'enterprise_price_kobo' => 46000,
            'fee_kobo' => 0,
            'active' => true,
        ], $overrides));
    }

    public function test_unauthenticated_and_non_admin_requests_are_rejected(): void
    {
        $plan = $this->createDataPlan();

        $this->getJson('/api/v1/admin/products')->assertUnauthorized();
        $this->postJson('/api/v1/admin/products', [])->assertUnauthorized();
        $this->patchJson("/api/v1/admin/products/{$plan->id}", [])->assertUnauthorized();
        $this->patchJson("/api/v1/admin/products/{$plan->id}/status", ['active' => false])->assertUnauthorized();

        foreach (['customer', 'reseller'] as $role) {
            $this->app['auth']->forgetGuards();
            $user = $this->createUser($role);
            $token = $user->createToken($role . '-test')->plainTextToken;

            $this->withToken($token)
                ->getJson('/api/v1/admin/products')
                ->assertForbidden()
                ->assertJsonPath('reason', 'admin_role_required');

            $this->withToken($token)
                ->postJson('/api/v1/admin/products', [
                    'code' => 'TEST-1GB',
                    'network' => 'MTN',
                    'name' => 'Test 1GB Plan',
                    'customer_price_kobo' => 50000,
                ])
                ->assertForbidden();

            $this->withToken($token)
                ->patchJson("/api/v1/admin/products/{$plan->id}/status", ['active' => false])
                ->assertForbidden();
        }
    }

    public function test_suspended_admin_is_rejected_from_admin_product_endpoints(): void
    {
        $suspendedAdmin = $this->createUser('admin', 'Suspended');
        $suspendedToken = $suspendedAdmin->createToken('suspended-admin')->plainTextToken;

        $this->withToken($suspendedToken)
            ->getJson('/api/v1/admin/products')
            ->assertForbidden()
            ->assertJsonPath('reason', 'user_not_eligible');
    }

    public function test_admin_can_list_filter_and_search_active_and_inactive_data_plans(): void
    {
        $admin = $this->createUser('admin');
        $token = $admin->createToken('admin-test')->plainTextToken;

        $activeMtn = $this->createDataPlan([
            'code' => 'MTN-1GB-SME',
            'network' => 'MTN',
            'name' => 'MTN 1GB SME Bundle',
            'active' => true,
        ]);
        $inactiveAirtel = $this->createDataPlan([
            'code' => 'AIRTEL-2GB-CORP',
            'network' => 'Airtel',
            'name' => 'Airtel 2GB Corporate',
            'category' => 'Corporate',
            'customer_price_kobo' => 80000,
            'active' => false,
        ]);
        VtuProduct::create([
            'code' => 'AIRTIME-MTN',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'MTN',
            'name' => 'MTN VTU Airtime',
            'customer_price_kobo' => 10000,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        $response = $this->withToken($token)
            ->getJson('/api/v1/admin/products')
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.summary.total', 2)
            ->assertJsonPath('data.summary.active', 1)
            ->assertJsonPath('data.summary.inactive', 1)
            ->assertJsonPath('data.summary.by_network.MTN', 1)
            ->assertJsonPath('data.summary.by_network.Airtel', 1);

        $returnedIds = array_column($response->json('data.items'), 'id');
        $this->assertContains($activeMtn->id, $returnedIds);
        $this->assertContains($inactiveAirtel->id, $returnedIds);
        $this->assertCount(2, $returnedIds);

        $this->withToken($token)
            ->getJson('/api/v1/admin/products?network=airtel&status=inactive&search=corp')
            ->assertOk()
            ->assertJsonPath('data.pagination.total', 1)
            ->assertJsonPath('data.items.0.id', $inactiveAirtel->id);
    }

    public function test_admin_can_create_edit_and_toggle_data_plans_with_audit_logs(): void
    {
        $admin = $this->createUser('admin');
        $token = $admin->createToken('admin-test')->plainTextToken;
        $customer = $this->createUser('customer');
        $customerToken = $customer->createToken('cust-test')->plainTextToken;

        $createResponse = $this->withToken($token)
            ->postJson('/api/v1/admin/products', [
                'code' => 'GLO-3GB-MONTHLY',
                'network' => 'GLO',
                'name' => 'Glo 3GB Monthly Plan',
                'category' => 'Monthly',
                'allowance_label' => '3GB',
                'validity_days' => 30,
                'provider' => 'vtu_ng',
                'environment' => 'sandbox',
                'provider_code' => 'sbx_glo_3gb',
                'provider_cost_kobo' => 95000,
                'customer_price_kobo' => 120000,
                'agent_price_kobo' => 110000,
                'premium_price_kobo' => 105000,
                'enterprise_price_kobo' => 100000,
                'fee_kobo' => 0,
                'active' => true,
                'reason' => 'Added Glo sandbox monthly bundle',
            ])
            ->assertCreated()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.audit_logged', true)
            ->assertJsonPath('data.product.network', 'Glo')
            ->assertJsonPath('data.product.code', 'GLO-3GB-MONTHLY')
            ->assertJsonPath('data.product.reseller_price_kobo', 110000);

        $productId = (string) $createResponse->json('data.product.id');

        $this->assertDatabaseHas('audit_logs', [
            'actor_id' => $admin->id,
            'action' => 'admin.vtu_product.created',
            'entity_type' => 'vtu_product',
            'entity_id' => $productId,
        ]);

        // Edit pricing and details
        $this->withToken($token)
            ->patchJson("/api/v1/admin/products/{$productId}", [
                'name' => 'Glo 3GB Mega Monthly',
                'customer_price_kobo' => 125000,
                'agent_price_kobo' => 112000,
                'premium_price_kobo' => 106000,
                'enterprise_price_kobo' => 101000,
                'reason' => 'Adjusted tariff margin after supplier update',
            ])
            ->assertOk()
            ->assertJsonPath('data.changed', true)
            ->assertJsonPath('data.audit_logged', true)
            ->assertJsonPath('data.product.name', 'Glo 3GB Mega Monthly')
            ->assertJsonPath('data.product.customer_price_kobo', 125000);

        $this->assertDatabaseHas('audit_logs', [
            'actor_id' => $admin->id,
            'action' => 'admin.vtu_product.updated',
            'entity_type' => 'vtu_product',
            'entity_id' => $productId,
        ]);

        // Customer sees active plan in VTU catalog
        $this->app['auth']->forgetGuards();
        $visibleBeforeDisable = $this->withToken($customerToken)
            ->getJson('/api/v1/vtu/data/plans')
            ->assertOk();
        $this->assertContains($productId, array_column($visibleBeforeDisable->json('data'), 'id'));

        // Deactivate plan
        $this->app['auth']->forgetGuards();
        $this->withToken($token)
            ->patchJson("/api/v1/admin/products/{$productId}/status", [
                'active' => false,
                'reason' => 'Temporarily disabled during Glo gateway check',
            ])
            ->assertOk()
            ->assertJsonPath('data.changed', true)
            ->assertJsonPath('data.product.active', false);

        // Customer catalog excludes inactive plan
        $this->app['auth']->forgetGuards();
        $visibleAfterDisable = $this->withToken($customerToken)
            ->getJson('/api/v1/vtu/data/plans')
            ->assertOk();
        $this->assertNotContains($productId, array_column($visibleAfterDisable->json('data'), 'id'));

        // Re-activate plan
        $this->app['auth']->forgetGuards();
        $this->withToken($token)
            ->patchJson("/api/v1/admin/products/{$productId}/status", [
                'active' => true,
                'reason' => 'Glo route restored',
            ])
            ->assertOk()
            ->assertJsonPath('data.changed', true)
            ->assertJsonPath('data.product.active', true);

        $this->assertSame(
            2,
            AuditLog::query()
                ->where('action', 'admin.vtu_product.status_updated')
                ->where('entity_id', $productId)
                ->count()
        );
    }

    public function test_tariff_hierarchy_duplicate_codes_and_production_sandbox_guards_are_enforced(): void
    {
        $admin = $this->createUser('admin');
        $token = $admin->createToken('admin-test')->plainTextToken;

        $existing = $this->createDataPlan([
            'code' => 'MTN-DUP-CHECK',
            'provider' => 'vtu_ng',
            'environment' => 'sandbox',
            'provider_code' => 'sbx_mtn_dup',
        ]);

        // Duplicate code rejected
        $this->withToken($token)
            ->postJson('/api/v1/admin/products', [
                'code' => 'mtn-dup-check',
                'network' => 'MTN',
                'name' => 'Duplicate Code Plan',
                'customer_price_kobo' => 60000,
            ])
            ->assertUnprocessable()
            ->assertJsonPath('success', false);

        // Duplicate provider_code within same provider/environment rejected cleanly
        $this->withToken($token)
            ->postJson('/api/v1/admin/products', [
                'code' => 'MTN-UNIQUE-CODE',
                'network' => 'MTN',
                'name' => 'Duplicate Provider Code Plan',
                'provider' => 'vtu_ng',
                'environment' => 'sandbox',
                'provider_code' => 'sbx_mtn_dup',
                'customer_price_kobo' => 60000,
            ])
            ->assertUnprocessable()
            ->assertJsonPath('success', false);

        // Below 50 NGN minimum rejected
        $this->withToken($token)
            ->patchJson("/api/v1/admin/products/{$existing->id}", [
                'customer_price_kobo' => 4000,
            ])
            ->assertUnprocessable()
            ->assertJsonPath('success', false);

        // Invalid hierarchy (Enterprise > Customer) rejected
        $this->withToken($token)
            ->patchJson("/api/v1/admin/products/{$existing->id}", [
                'customer_price_kobo' => 50000,
                'agent_price_kobo' => 48000,
                'premium_price_kobo' => 47000,
                'enterprise_price_kobo' => 55000,
            ])
            ->assertUnprocessable()
            ->assertJsonPath('success', false);

        $this->assertSame(55000, $existing->fresh()->customer_price_kobo);
    }
}
