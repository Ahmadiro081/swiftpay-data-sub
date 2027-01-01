<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\SecurityEvent;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;
use Tests\TestCase;

class SuperAdminSessionMonitoringTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));
    }

    private function createUserWithRole(string $role, string $name = 'Test User'): User
    {
        $suffix = Str::lower(Str::random(8));

        return User::create([
            'full_name' => $name,
            'email' => "{$role}-sess-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'transaction_pin_hash' => Hash::make('4829'),
            'role' => $role,
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_unauthenticated_ordinary_admin_and_customer_access_are_denied(): void
    {
        $this->getJson('/api/v1/admin/monitoring/sessions')->assertStatus(401);
        $this->deleteJson('/api/v1/admin/monitoring/sessions/1')->assertStatus(401);

        $admin = $this->createUserWithRole('admin', 'Ordinary Admin');
        $adminToken = $admin->createToken('danmusa-api')->plainTextToken;
        $this->withToken($adminToken)->getJson('/api/v1/admin/monitoring/sessions')->assertStatus(403);
        $this->withToken($adminToken)->deleteJson('/api/v1/admin/monitoring/sessions/1')->assertStatus(403);

        $customer = $this->createUserWithRole('customer', 'Customer User');
        $customerToken = $customer->createToken('danmusa-api')->plainTextToken;
        $this->withToken($customerToken)->getJson('/api/v1/admin/monitoring/sessions')->assertStatus(403);
        $this->withToken($customerToken)->deleteJson('/api/v1/admin/monitoring/sessions/1')->assertStatus(403);
    }

    public function test_super_admin_lists_active_sessions_excludes_both_expiration_types_and_never_exposes_hashes(): void
    {
        config()->set('sanctum.expiration', 60); // 60 minutes global expiration

        $superAdmin = $this->createUserWithRole('super_admin', 'Root Super Admin');
        $customer = $this->createUserWithRole('customer', 'Amina Bello');
        $reseller = $this->createUserWithRole('reseller', 'Musa Reseller');

        $superAdminAuth = $superAdmin->createToken('danmusa-api');
        $customerActive = $customer->createToken('danmusa-google-api');
        $resellerActive = $reseller->createToken('danmusa-api');

        // 1) Explicitly expired via expires_at (even though created_at is recent)
        $explicitlyExpired = $customer->createToken('danmusa-api', ['*'], now()->subMinutes(5));

        // 2) Globally expired via created_at > config('sanctum.expiration') even with expires_at = null
        $globallyExpired = $reseller->createToken('danmusa-api');
        PersonalAccessToken::query()
            ->where('id', $globallyExpired->accessToken->id)
            ->update(['created_at' => now()->subMinutes(90)]);

        // Set last_used_at to verify ordering by last activity
        PersonalAccessToken::query()
            ->where('id', $customerActive->accessToken->id)
            ->update(['last_used_at' => now()->subMinutes(2)]);
        PersonalAccessToken::query()
            ->where('id', $resellerActive->accessToken->id)
            ->update(['last_used_at' => now()->subMinutes(10)]);

        $response = $this->withToken($superAdminAuth->plainTextToken)
            ->getJson('/api/v1/admin/monitoring/sessions?per_page=10')
            ->assertStatus(200);

        $items = $response->json('data.items');
        $returnedIds = array_column($items, 'id');

        $this->assertCount(3, $items);
        $this->assertContains($superAdminAuth->accessToken->id, $returnedIds);
        $this->assertContains($customerActive->accessToken->id, $returnedIds);
        $this->assertContains($resellerActive->accessToken->id, $returnedIds);
        $this->assertNotContains($explicitlyExpired->accessToken->id, $returnedIds);
        $this->assertNotContains($globallyExpired->accessToken->id, $returnedIds);

        // Verify is_current flag
        $currentRows = array_values(array_filter($items, static fn (array $r): bool => $r['is_current'] === true));
        $this->assertCount(1, $currentRows);
        $this->assertSame($superAdminAuth->accessToken->id, $currentRows[0]['id']);

        // Verify role & search filters
        $filtered = $this->withToken($superAdminAuth->plainTextToken)
            ->getJson('/api/v1/admin/monitoring/sessions?role=customer&search=amina')
            ->assertStatus(200);
        $this->assertCount(1, $filtered->json('data.items'));
        $this->assertSame($customerActive->accessToken->id, $filtered->json('data.items.0.id'));

        // Verify no token hash, plain-text token, password, or PIN hash appears in response
        $rawBody = (string) $response->getContent();
        $this->assertStringNotContainsString($superAdminAuth->accessToken->token, $rawBody);
        $this->assertStringNotContainsString($customerActive->accessToken->token, $rawBody);
        $this->assertStringNotContainsString('Str0ngPass!23', $rawBody);
        $this->assertStringNotContainsString('transaction_pin_hash', $rawBody);
        $this->assertArrayNotHasKey('token', $items[0]);
    }

    public function test_super_admin_can_revoke_individual_session_and_cannot_revoke_current_session(): void
    {
        $superAdmin = $this->createUserWithRole('super_admin', 'Root Super Admin');
        $customer = $this->createUserWithRole('customer', 'Target Customer');

        $superAdminAuth = $superAdmin->createToken('danmusa-api');
        $targetSessionA = $customer->createToken('danmusa-api');
        $targetSessionB = $customer->createToken('danmusa-google-api');

        // Reject revoking current Super Admin session with 422
        $this->withToken($superAdminAuth->plainTextToken)
            ->deleteJson('/api/v1/admin/monitoring/sessions/' . $superAdminAuth->accessToken->id)
            ->assertStatus(422);

        $this->assertNotNull(PersonalAccessToken::find($superAdminAuth->accessToken->id));

        // Invalid ID -> 422, non-existent ID -> 404
        $this->withToken($superAdminAuth->plainTextToken)
            ->deleteJson('/api/v1/admin/monitoring/sessions/not-a-number')
            ->assertStatus(422);

        $this->withToken($superAdminAuth->plainTextToken)
            ->deleteJson('/api/v1/admin/monitoring/sessions/999999')
            ->assertStatus(404);

        // Revoke only targetSessionA
        $revokeResp = $this->withToken($superAdminAuth->plainTextToken)
            ->deleteJson('/api/v1/admin/monitoring/sessions/' . $targetSessionA->accessToken->id)
            ->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => [
                    'revoked_token_id' => $targetSessionA->accessToken->id,
                    'target_user_id' => (string) $customer->id,
                ],
            ]);

        $this->assertNull(PersonalAccessToken::find($targetSessionA->accessToken->id));
        // targetSessionB and superAdminAuth remain active
        $this->assertNotNull(PersonalAccessToken::find($targetSessionB->accessToken->id));
        $this->assertNotNull(PersonalAccessToken::find($superAdminAuth->accessToken->id));

        // Verify AuditLog and SecurityEvent were created without exposing token hashes
        $audit = AuditLog::query()
            ->where('action', SecurityEvent::EVENT_SESSION_REVOKED)
            ->where('entity_id', (string) $targetSessionA->accessToken->id)
            ->first();
        $this->assertNotNull($audit);
        $this->assertSame((string) $superAdmin->id, (string) $audit->actor_id);

        $secEvent = SecurityEvent::query()
            ->where('event_type', SecurityEvent::EVENT_SESSION_REVOKED)
            ->where('target_user_id', (string) $customer->id)
            ->first();
        $this->assertNotNull($secEvent);
        $this->assertSame($targetSessionA->accessToken->id, $secEvent->metadata['session_id'] ?? null);
        $this->assertStringNotContainsString($targetSessionA->accessToken->token, (string) $revokeResp->getContent());
    }
}
