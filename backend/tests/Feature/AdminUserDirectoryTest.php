<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\Wallet;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class AdminUserDirectoryTest extends TestCase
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
            'transaction_pin_hash' => 'secret-pin-hash',
            'google_id' => 'google-oauth-sub-' . Str::random(8),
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
        $this->getJson('/api/v1/admin/users')->assertStatus(401);
        $this->getJson('/api/v1/admin/resellers')->assertStatus(401);
    }

    public function test_customer_and_reseller_receive_403_even_with_spoofed_role_headers(): void
    {
        $customer = $this->createUserWithWallet(['role' => 'customer']);
        $reseller = $this->createUserWithWallet(['role' => 'reseller']);

        $customerToken = $customer->createToken('test')->plainTextToken;
        $resellerToken = $reseller->createToken('test')->plainTextToken;

        $this->withToken($customerToken)
            ->withHeaders(['X-User-Role' => 'admin'])
            ->getJson('/api/v1/admin/users?role=admin')
            ->assertStatus(403)
            ->assertJsonPath('success', false)
            ->assertJsonPath('reason', 'admin_role_required');

        $this->withToken($customerToken)
            ->getJson('/api/v1/admin/resellers')
            ->assertStatus(403);

        $this->withToken($resellerToken)
            ->withHeaders(['X-User-Role' => 'admin'])
            ->getJson('/api/v1/admin/users')
            ->assertStatus(403);

        $this->withToken($resellerToken)
            ->getJson('/api/v1/admin/resellers')
            ->assertStatus(403);
    }

    public function test_admin_can_retrieve_customers_only_without_sensitive_fields(): void
    {
        $admin = $this->createUserWithWallet([
            'full_name' => 'Platform Admin',
            'email' => 'admin@example.com',
            'role' => 'admin',
            'status' => 'Active',
        ]);

        $customer = $this->createUserWithWallet([
            'full_name' => 'Amina Yusuf',
            'email' => 'amina@example.com',
            'phone' => '08031112222',
            'role' => 'customer',
            'status' => 'Active',
        ], 250000);

        $this->createUserWithWallet([
            'full_name' => 'Sadiq Reseller',
            'email' => 'sadiq@example.com',
            'role' => 'reseller',
            'status' => 'Active',
        ]);

        $token = $admin->createToken('admin-test')->plainTextToken;

        $response = $this->withToken($token)
            ->getJson('/api/v1/admin/users')
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.pagination.total', 1)
            ->assertJsonPath('data.items.0.id', $customer->id)
            ->assertJsonPath('data.items.0.role', 'customer')
            ->assertJsonPath('data.items.0.wallet.available_balance_kobo', 250000);

        $firstItem = $response->json('data.items.0');
        $this->assertArrayNotHasKey('password', $firstItem);
        $this->assertArrayNotHasKey('remember_token', $firstItem);
        $this->assertArrayNotHasKey('transaction_pin_hash', $firstItem);
        $this->assertArrayNotHasKey('google_id', $firstItem);
        $this->assertArrayNotHasKey('tokens', $firstItem);
    }

    public function test_customer_directory_supports_search_status_filter_and_pagination(): void
    {
        $admin = $this->createUserWithWallet(['role' => 'admin']);
        $token = $admin->createToken('admin-test')->plainTextToken;

        $this->createUserWithWallet([
            'full_name' => 'Ibrahim Musa',
            'email' => 'ibrahim@example.com',
            'phone' => '08039990001',
            'role' => 'customer',
            'status' => 'Active',
        ]);
        $this->createUserWithWallet([
            'full_name' => 'Zainab Bello',
            'email' => 'zainab@example.com',
            'phone' => '08039990002',
            'role' => 'customer',
            'status' => 'Suspended',
        ]);
        $this->createUserWithWallet([
            'full_name' => 'Musa Kabir',
            'email' => 'musa@example.com',
            'phone' => '08039990003',
            'role' => 'customer',
            'status' => 'Pending Verification',
        ]);

        // Search by phone
        $this->withToken($token)
            ->getJson('/api/v1/admin/users?search=08039990002')
            ->assertOk()
            ->assertJsonPath('data.pagination.total', 1)
            ->assertJsonPath('data.items.0.email', 'zainab@example.com');

        // Filter by status
        $this->withToken($token)
            ->getJson('/api/v1/admin/users?status=Suspended')
            ->assertOk()
            ->assertJsonPath('data.pagination.total', 1)
            ->assertJsonPath('data.items.0.status', 'Suspended');

        // Pagination
        $this->withToken($token)
            ->getJson('/api/v1/admin/users?per_page=2&page=2')
            ->assertOk()
            ->assertJsonPath('data.pagination.current_page', 2)
            ->assertJsonPath('data.pagination.per_page', 2)
            ->assertJsonPath('data.pagination.total', 3)
            ->assertJsonCount(1, 'data.items');
    }

    public function test_admin_can_retrieve_resellers_with_profiles_and_without_fabricated_data(): void
    {
        $admin = $this->createUserWithWallet(['role' => 'admin']);
        $token = $admin->createToken('admin-test')->plainTextToken;

        $this->createUserWithWallet(['role' => 'customer']);

        $resellerWithProfile = $this->createUserWithWallet([
            'full_name' => 'Sadiq Danmusa',
            'email' => 'sadiq.partner@example.com',
            'role' => 'reseller',
            'status' => 'Active',
        ], 1500000);

        DB::table('reseller_profiles')->insert([
            'id' => (string) Str::uuid(),
            'user_id' => $resellerWithProfile->id,
            'reseller_level' => 'Agent',
            'business_name' => 'Danmusa Express',
            'api_access_enabled' => true,
            'webhook_url' => 'https://internal.secret.webhook/hook',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $resellerWithoutProfile = $this->createUserWithWallet([
            'full_name' => 'Usman Partner',
            'email' => 'usman.partner@example.com',
            'role' => 'reseller',
            'status' => 'Pending Verification',
        ]);

        $response = $this->withToken($token)
            ->getJson('/api/v1/admin/resellers')
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.pagination.total', 2);

        $items = collect($response->json('data.items'))->keyBy('id');

        $this->assertSame('Danmusa Express', $items[$resellerWithProfile->id]['reseller_profile']['business_name']);
        $this->assertSame('Agent', $items[$resellerWithProfile->id]['reseller_profile']['reseller_level']);
        $this->assertTrue($items[$resellerWithProfile->id]['reseller_profile']['api_access_enabled']);
        $this->assertArrayNotHasKey('webhook_url', $items[$resellerWithProfile->id]['reseller_profile']);
        $this->assertArrayNotHasKey('password', $items[$resellerWithProfile->id]);

        // Must NOT invent reseller profile data when no row exists
        $this->assertNull($items[$resellerWithoutProfile->id]['reseller_profile']);

        // Search by business name
        $this->withToken($token)
            ->getJson('/api/v1/admin/resellers?search=Danmusa%20Express')
            ->assertOk()
            ->assertJsonPath('data.pagination.total', 1)
            ->assertJsonPath('data.items.0.id', $resellerWithProfile->id);
    }

    public function test_existing_login_and_auth_me_remain_functional(): void
    {
        $admin = $this->createUserWithWallet([
            'full_name' => 'Existing Admin',
            'email' => 'login.admin@example.com',
            'role' => 'admin',
            'status' => 'Active',
        ]);

        $loginResponse = $this->postJson('/api/v1/auth/login', [
            'identifier' => 'login.admin@example.com',
            'password' => 'Password123',
        ])->assertOk()->assertJsonPath('success', true);

        $token = $loginResponse->json('data.token');
        $this->assertNotEmpty($token);

        $this->withToken($token)
            ->getJson('/api/v1/auth/me')
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.user.id', $admin->id)
            ->assertJsonPath('data.user.role', 'admin');
    }
}
