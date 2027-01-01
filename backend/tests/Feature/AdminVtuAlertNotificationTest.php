<?php

namespace Tests\Feature;

use App\Models\NotificationOutbox;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AdminVtuAlertNotificationTest extends TestCase
{
    use RefreshDatabase;

    public function test_pending_and_failed_airtime_orders_notify_admin_and_super_admin_without_blocking_checkout(): void
    {
        config([
            'services.vtu.driver' => 'datasnap',
            'services.datasnap.base_url' => 'https://datasnap.ng',
            'services.datasnap.api_key' => 'test-datasnap-key',
            'services.datasnap.timeout' => 15,
        ]);

        $superAdmin = User::create([
            'full_name' => 'Root Super Admin',
            'email' => 'superadmin@danmusa.test',
            'phone' => '08011111111',
            'password' => 'Str0ngPass!23',
            'role' => 'super_admin',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'SUP' . strtoupper(Str::random(6)),
        ]);

        $admin = User::create([
            'full_name' => 'Ops Admin',
            'email' => 'opsadmin@danmusa.test',
            'phone' => '08022222222',
            'password' => 'Str0ngPass!23',
            'role' => 'admin',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'ADM' . strtoupper(Str::random(6)),
        ]);

        $customer = User::create([
            'full_name' => 'Test Customer',
            'email' => 'cust@danmusa.test',
            'phone' => '08033333333',
            'password' => 'Str0ngPass!23',
            'transaction_pin_hash' => bcrypt('1234'),
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'CUS' . strtoupper(Str::random(6)),
        ]);

        Wallet::create([
            'user_id' => $customer->id,
            'currency' => 'NGN',
            'available_balance_kobo' => 100000,
            'ledger_balance_kobo' => 100000,
            'locked_balance_kobo' => 0,
            'status' => 'Active',
        ]);

        VtuProduct::create([
            'code' => 'AIR-MTN-DS',
            'service' => VtuProduct::SERVICE_AIRTIME,
            'network' => 'MTN',
            'provider' => VtuProduct::PROVIDER_DATASNAP,
            'environment' => VtuProduct::ENV_PRODUCTION,
            'name' => 'MTN Airtime',
            'customer_price_kobo' => 0,
            'fee_kobo' => 0,
            'active' => true,
        ]);

        Http::fake([
            'https://datasnap.ng/api/airtime/*' => Http::sequence()
                ->push(['transaction_status' => 2, 'message' => 'Insufficient vendor balance'], 200)
                ->push(['transaction_status' => 1, 'message' => 'Vendor wallet empty'], 200),
        ]);

        Sanctum::actingAs($customer);

        // 1. Pending order notifies both admin and super_admin.
        $pendingRes = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/airtime', [
                'network' => 'MTN',
                'phone' => '08146557980',
                'amount' => 200,
                'transaction_pin' => '1234',
            ]);

        $pendingRes->assertStatus(202)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_PENDING);

        $pendingRef = (string) $pendingRes->json('data.order.reference');

        $this->assertSame(
            2,
            NotificationOutbox::query()
                ->where('event_type', 'admin_vtu_order_alert')
                ->whereIn('user_id', [$superAdmin->id, $admin->id])
                ->count()
        );

        // 2. Failed order (e.g. vendor balance insufficient) also notifies admin & super_admin.
        $failedRes = $this->withHeaders(['Idempotency-Key' => (string) Str::uuid()])
            ->postJson('/api/v1/vtu/orders/airtime', [
                'network' => 'MTN',
                'phone' => '08146557980',
                'amount' => 200,
                'transaction_pin' => '1234',
            ]);

        $failedRes->assertStatus(502)
            ->assertJsonPath('data.order.status', VtuOrder::STATUS_REVERSED);

        $this->assertSame(
            4,
            NotificationOutbox::query()
                ->where('event_type', 'admin_vtu_order_alert')
                ->count()
        );

        $this->assertDatabaseHas('notification_outbox', [
            'event_type' => 'admin_vtu_order_alert',
            'user_id' => $superAdmin->id,
            'related_entity_type' => 'vtu_order',
        ]);

        $alerts = NotificationOutbox::query()
            ->where('event_type', 'admin_vtu_order_alert')
            ->get();
        foreach ($alerts as $alert) {
            $this->assertNotEmpty(trim((string) ($alert->payload['text_body'] ?? '')));
            $this->assertNotEmpty(trim((string) ($alert->payload['html_body'] ?? '')));
        }
        $this->assertNotEmpty($pendingRef);
    }

    public function test_admin_login_security_alert_enqueues_non_empty_text_and_html_body(): void
    {
        $admin = User::create([
            'full_name' => 'Login Alert Admin',
            'email' => 'loginalert@danmusa.test',
            'phone' => '08044444444',
            'password' => 'Str0ngPass!23',
            'role' => 'admin',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'LGN' . strtoupper(Str::random(6)),
        ]);

        $this->postJson('/api/v1/auth/login', [
            'identifier' => $admin->email,
            'password' => 'Str0ngPass!23',
        ])->assertStatus(200);

        $alert = NotificationOutbox::query()
            ->where('event_type', 'admin.security_login_alert')
            ->where('user_id', $admin->id)
            ->first();

        $this->assertNotNull($alert);
        $this->assertNotEmpty(trim((string) ($alert->payload['text_body'] ?? '')));
        $this->assertNotEmpty(trim((string) ($alert->payload['html_body'] ?? '')));
    }
}
