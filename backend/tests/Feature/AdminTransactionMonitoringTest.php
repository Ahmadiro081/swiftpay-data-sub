<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Tests\TestCase;

class AdminTransactionMonitoringTest extends TestCase
{
    use RefreshDatabase;

    private function createUserWithWallet(array $overrides = [], int $balanceKobo = 100000): array
    {
        $user = User::create(array_merge([
            'full_name' => 'Test Customer',
            'email' => 'user-' . Str::random(6) . '@example.com',
            'phone' => '0803' . random_int(1000000, 9999999),
            'password' => 'Password123',
            'role' => 'customer',
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
            'transaction_pin_hash' => 'secret-pin-hash',
        ], $overrides));

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => $balanceKobo,
            'ledger_balance_kobo' => $balanceKobo,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        return [$user, $wallet];
    }

    public function test_unauthenticated_requests_receive_401(): void
    {
        $id = (string) Str::uuid();

        $this->getJson('/api/v1/admin/transactions')->assertStatus(401);
        $this->getJson("/api/v1/admin/transactions/{$id}")->assertStatus(401);
        $this->getJson('/api/v1/admin/audit-logs')->assertStatus(401);
    }

    public function test_customer_and_reseller_receive_403(): void
    {
        [$customer] = $this->createUserWithWallet(['role' => 'customer']);
        [$reseller] = $this->createUserWithWallet(['role' => 'reseller']);
        $id = (string) Str::uuid();

        $customerToken = $customer->createToken('test')->plainTextToken;
        $resellerToken = $reseller->createToken('test')->plainTextToken;

        foreach ([$customerToken, $resellerToken] as $token) {
            $this->withToken($token)
                ->withHeaders(['X-User-Role' => 'admin'])
                ->getJson('/api/v1/admin/transactions')
                ->assertStatus(403)
                ->assertJsonPath('reason', 'admin_role_required');

            $this->withToken($token)
                ->getJson("/api/v1/admin/transactions/{$id}")
                ->assertStatus(403);

            $this->withToken($token)
                ->getJson('/api/v1/admin/audit-logs')
                ->assertStatus(403);
        }
    }

    public function test_admin_can_list_transactions_inspect_detail_and_no_sensitive_fields_leak(): void
    {
        [$admin] = $this->createUserWithWallet(['role' => 'admin', 'full_name' => 'Admin Operator']);
        $adminToken = $admin->createToken('admin')->plainTextToken;

        [$custA, $walA] = $this->createUserWithWallet([
            'full_name' => 'Halima Bello',
            'email' => 'halima@example.com',
            'phone' => '08031110001',
        ], 250000);

        [$custB, $walB] = $this->createUserWithWallet([
            'full_name' => 'Sadiq Danmusa',
            'email' => 'sadiq@example.com',
            'phone' => '08032220002',
            'role' => 'reseller',
        ], 500000);

        $order = VtuOrder::create([
            'reference' => 'ORD-MTN-1001',
            'idempotency_key' => 'secret-order-idem-key',
            'user_id' => $custA->id,
            'service' => 'data',
            'network' => 'MTN',
            'recipient' => '08031110001',
            'amount_kobo' => 31000,
            'fee_kobo' => 0,
            'total_charged_kobo' => 31000,
            'reseller_margin_kobo' => 0,
            'status' => 'Successful',
            'provider_reference' => 'SECRET-PROVIDER-REF-999',
            'metadata' => ['internal_gateway_secret' => 'do-not-leak'],
            'completed_at' => now(),
        ]);

        $txData = WalletTransaction::create([
            'wallet_id' => $walA->id,
            'user_id' => $custA->id,
            'reference' => 'DDS-DAT-1001',
            'idempotency_key' => 'secret-tx-idem-1001',
            'direction' => 'debit',
            'source' => WalletTransaction::SOURCE_VTU_DATA,
            'amount_kobo' => 31000,
            'balance_before_kobo' => 281000,
            'balance_after_kobo' => 250000,
            'status' => WalletTransaction::STATUS_SUCCESSFUL,
            'description' => 'MTN 1GB SME for 08031110001',
            'related_order_id' => $order->id,
        ]);

        $txFunding = WalletTransaction::create([
            'wallet_id' => $walB->id,
            'user_id' => $custB->id,
            'reference' => 'DDS-DEP-2002',
            'idempotency_key' => 'secret-tx-idem-2002',
            'direction' => 'credit',
            'source' => WalletTransaction::SOURCE_DEPOSIT_PAYSTACK,
            'amount_kobo' => 100000,
            'balance_before_kobo' => 400000,
            'balance_after_kobo' => 500000,
            'status' => WalletTransaction::STATUS_PENDING,
            'description' => 'Paystack wallet funding',
        ]);

        $listRes = $this->withToken($adminToken)
            ->getJson('/api/v1/admin/transactions')
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.pagination.total', 2)
            ->assertJsonPath('data.summary.total', 2)
            ->assertJsonPath('data.summary.successful', 1)
            ->assertJsonPath('data.summary.pending', 1)
            ->assertJsonPath('data.summary.total_volume_kobo', 131000);

        $firstRow = $listRes->json('data.items.0');
        $this->assertArrayNotHasKey('idempotency_key', $firstRow);
        $this->assertArrayNotHasKey('password', $firstRow['customer']);
        $this->assertArrayNotHasKey('transaction_pin_hash', $firstRow['customer']);

        // Detail endpoint with linked order
        $detailRes = $this->withToken($adminToken)
            ->getJson("/api/v1/admin/transactions/{$txData->id}")
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.transaction.id', $txData->id)
            ->assertJsonPath('data.transaction.reference', 'DDS-DAT-1001')
            ->assertJsonPath('data.transaction.customer.email', 'halima@example.com')
            ->assertJsonPath('data.transaction.wallet.available_balance_kobo', 250000)
            ->assertJsonPath('data.transaction.related_order.reference', 'ORD-MTN-1001');

        $txPayload = $detailRes->json('data.transaction');
        $this->assertArrayNotHasKey('idempotency_key', $txPayload);
        $this->assertArrayNotHasKey('provider_reference', $txPayload['related_order']);
        $this->assertArrayNotHasKey('metadata', $txPayload['related_order']);

        // Detail endpoint without linked order
        $this->withToken($adminToken)
            ->getJson("/api/v1/admin/transactions/{$txFunding->id}")
            ->assertOk()
            ->assertJsonPath('data.transaction.related_order', null);

        // Non-existent UUID -> 404, malformed UUID -> 422
        $this->withToken($adminToken)
            ->getJson('/api/v1/admin/transactions/' . Str::uuid())
            ->assertStatus(404);
        $this->withToken($adminToken)
            ->getJson('/api/v1/admin/transactions/bad-uuid')
            ->assertStatus(422);
    }

    public function test_transaction_search_type_status_date_range_and_pagination(): void
    {
        [$admin] = $this->createUserWithWallet(['role' => 'admin']);
        $adminToken = $admin->createToken('admin')->plainTextToken;

        [$custA, $walA] = $this->createUserWithWallet([
            'full_name' => 'Musa Ibrahim',
            'email' => 'musa@example.com',
            'phone' => '08037778888',
        ]);

        $tx1 = WalletTransaction::create([
            'wallet_id' => $walA->id,
            'user_id' => $custA->id,
            'reference' => 'DDS-AIR-3001',
            'direction' => 'debit',
            'source' => WalletTransaction::SOURCE_VTU_AIRTIME,
            'amount_kobo' => 50000,
            'balance_before_kobo' => 100000,
            'balance_after_kobo' => 50000,
            'status' => WalletTransaction::STATUS_SUCCESSFUL,
            'description' => 'MTN Airtime',
        ]);
        WalletTransaction::query()->whereKey($tx1->id)->update([
            'created_at' => Carbon::parse('2026-12-01 10:00:00'),
        ]);

        $tx2 = WalletTransaction::create([
            'wallet_id' => $walA->id,
            'user_id' => $custA->id,
            'reference' => 'DDS-DEP-3002',
            'direction' => 'credit',
            'source' => WalletTransaction::SOURCE_DEPOSIT_BANK_TRANSFER,
            'amount_kobo' => 200000,
            'balance_before_kobo' => 50000,
            'balance_after_kobo' => 250000,
            'status' => WalletTransaction::STATUS_FAILED,
            'description' => 'Bank Transfer deposit',
        ]);
        WalletTransaction::query()->whereKey($tx2->id)->update([
            'created_at' => Carbon::parse('2026-12-10 12:00:00'),
        ]);

        $tx3 = WalletTransaction::create([
            'wallet_id' => $walA->id,
            'user_id' => $custA->id,
            'reference' => 'DDS-DAT-3003',
            'direction' => 'debit',
            'source' => WalletTransaction::SOURCE_VTU_DATA,
            'amount_kobo' => 60000,
            'balance_before_kobo' => 250000,
            'balance_after_kobo' => 190000,
            'status' => WalletTransaction::STATUS_SUCCESSFUL,
            'description' => 'Airtel Data',
        ]);
        WalletTransaction::query()->whereKey($tx3->id)->update([
            'created_at' => Carbon::parse('2026-12-15 15:00:00'),
        ]);

        // Search by customer phone
        $this->withToken($adminToken)
            ->getJson('/api/v1/admin/transactions?search=08037778888')
            ->assertOk()
            ->assertJsonPath('data.pagination.total', 3);

        // Search by reference
        $this->withToken($adminToken)
            ->getJson('/api/v1/admin/transactions?search=DDS-DEP-3002')
            ->assertOk()
            ->assertJsonPath('data.pagination.total', 1)
            ->assertJsonPath('data.items.0.reference', 'DDS-DEP-3002');

        // Filter by type & status
        $this->withToken($adminToken)
            ->getJson('/api/v1/admin/transactions?type=funding&status=Failed')
            ->assertOk()
            ->assertJsonPath('data.pagination.total', 1)
            ->assertJsonPath('data.items.0.id', $tx2->id);

        // Date range filter
        $this->withToken($adminToken)
            ->getJson('/api/v1/admin/transactions?from_date=2026-12-09&to_date=2026-12-12')
            ->assertOk()
            ->assertJsonPath('data.pagination.total', 1)
            ->assertJsonPath('data.items.0.reference', 'DDS-DEP-3002');

        // Invalid date order -> 422
        $this->withToken($adminToken)
            ->getJson('/api/v1/admin/transactions?from_date=2026-12-15&to_date=2026-12-01')
            ->assertStatus(422);

        // Pagination
        $this->withToken($adminToken)
            ->getJson('/api/v1/admin/transactions?per_page=2&page=2')
            ->assertOk()
            ->assertJsonPath('data.pagination.current_page', 2)
            ->assertJsonPath('data.pagination.total', 3)
            ->assertJsonCount(1, 'data.items');
    }

    public function test_admin_can_read_audit_logs_without_sensitive_client_headers(): void
    {
        [$admin] = $this->createUserWithWallet([
            'role' => 'admin',
            'full_name' => 'Audit Admin',
            'email' => 'audit.admin@example.com',
        ]);
        $adminToken = $admin->createToken('admin')->plainTextToken;

        $log = AuditLog::create([
            'actor_id' => $admin->id,
            'action' => 'admin.user.status_updated',
            'entity_type' => 'user',
            'entity_id' => (string) Str::uuid(),
            'old_values' => ['status' => 'Active'],
            'new_values' => ['status' => 'Suspended', 'reason' => 'Compliance check'],
            'ip_address' => '192.168.1.99',
            'user_agent' => 'SecretDeviceAgent/1.0',
        ]);

        $res = $this->withToken($adminToken)
            ->getJson('/api/v1/admin/audit-logs?search=status_updated')
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.pagination.total', 1)
            ->assertJsonPath('data.items.0.id', $log->id)
            ->assertJsonPath('data.items.0.actor.email', 'audit.admin@example.com')
            ->assertJsonPath('data.items.0.new_values.status', 'Suspended');

        $entry = $res->json('data.items.0');
        $this->assertArrayNotHasKey('ip_address', $entry);
        $this->assertArrayNotHasKey('user_agent', $entry);
    }
}
