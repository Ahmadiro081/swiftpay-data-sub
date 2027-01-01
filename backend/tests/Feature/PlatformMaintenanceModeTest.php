<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\Wallet;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PlatformMaintenanceModeTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));
    }

    private function createUser(string $role, int $balanceKobo = 100000): User
    {
        $suffix = Str::lower(Str::random(8));
        $user = User::create([
            'full_name' => ucfirst($role) . ' Test',
            'email' => "{$role}-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'transaction_pin_hash' => bcrypt('1234'),
            'role' => $role,
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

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

    public function test_super_admin_can_toggle_maintenance_mode_and_block_purchases_safely(): void
    {
        $superAdmin = $this->createUser('super_admin');
        $customer = $this->createUser('customer', 500000);

        // 1. Maintenance mode defaults to false.
        $this->getJson('/api/v1/platform/status')
            ->assertOk()
            ->assertJsonPath('data.maintenance_mode', false);

        // 2. Customer cannot change platform settings.
        Sanctum::actingAs($customer);
        $this->patchJson('/api/v1/admin/settings', [
            'support_email' => 'support@swiftpaydatasub.com.ng',
            'support_phone' => '08146557980 / +234 812 778 8790',
            'electricity_service_fee' => 100,
            'cable_tv_service_fee' => 100,
            'maintenance_mode' => true,
        ])->assertStatus(403);

        // 3. Super Admin enables maintenance mode with custom message.
        Sanctum::actingAs($superAdmin);
        $this->patchJson('/api/v1/admin/settings', [
            'support_email' => 'support@swiftpaydatasub.com.ng',
            'support_phone' => '08146557980 / +234 812 778 8790',
            'electricity_service_fee' => 100,
            'cable_tv_service_fee' => 100,
            'maintenance_mode' => true,
            'maintenance_message' => 'Scheduled upgrade in progress.',
        ])
            ->assertOk()
            ->assertJsonPath('settings.maintenance_mode', true);

        $this->getJson('/api/v1/platform/status')
            ->assertOk()
            ->assertJsonPath('data.maintenance_mode', true)
            ->assertJsonPath('data.maintenance_message', 'Scheduled upgrade in progress.');

        // 4. Customer purchases and funding are blocked with 503 while maintenance is active.
        Sanctum::actingAs($customer);
        $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/airtime', [
                'network' => 'MTN',
                'phone' => '08031234567',
                'amount' => 100,
                'transaction_pin' => '1234',
            ])
            ->assertStatus(503)
            ->assertJsonPath('maintenance_mode', true)
            ->assertJsonPath('message', 'Scheduled upgrade in progress.');

        $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/wallet/fund/paystack/initialize', [
                'amount_ngn' => 500,
            ])
            ->assertStatus(503)
            ->assertJsonPath('maintenance_mode', true);

        // 5. Customer login and registration are blocked with 503, while Super Admin can still log in.
        $this->postJson('/api/v1/auth/login', [
            'identifier' => $customer->email,
            'password' => 'Str0ngPass!23',
        ])
            ->assertStatus(503)
            ->assertJsonPath('maintenance_mode', true);

        $this->postJson('/api/v1/auth/register', [
            'full_name' => 'New User',
            'email' => 'new-user-' . Str::lower(Str::random(6)) . '@danmusa.test',
            'phone' => '08031234567',
            'password' => 'Str0ngPass!23',
            'password_confirmation' => 'Str0ngPass!23',
        ])
            ->assertStatus(503)
            ->assertJsonPath('maintenance_mode', true);

        $this->postJson('/api/v1/auth/login', [
            'identifier' => $superAdmin->email,
            'password' => 'Str0ngPass!23',
        ])
            ->assertOk()
            ->assertJsonPath('success', true);

        $this->assertDatabaseHas('audit_logs', [
            'actor_id' => $superAdmin->id,
            'action' => 'admin.login_alert',
        ]);
        $outbox = \App\Models\NotificationOutbox::query()
            ->where('user_id', $superAdmin->id)
            ->where('event_type', 'admin.security_login_alert')
            ->first();
        $this->assertNotNull($outbox);
        $this->assertSame($superAdmin->email, $outbox->recipient);

        // 6. Super Admin can still disable maintenance mode.
        Sanctum::actingAs($superAdmin);
        $this->patchJson('/api/v1/admin/settings', [
            'support_email' => 'support@swiftpaydatasub.com.ng',
            'support_phone' => '08146557980 / +234 812 778 8790',
            'electricity_service_fee' => 100,
            'cable_tv_service_fee' => 100,
            'maintenance_mode' => false,
        ])
            ->assertOk()
            ->assertJsonPath('settings.maintenance_mode', false);
    }
}
