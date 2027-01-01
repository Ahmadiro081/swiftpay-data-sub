<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\User;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SuperAdminWalletAdjustmentTest extends TestCase
{
    use RefreshDatabase;

    private function createUserWithWallet(string $role, int $balanceKobo = 0): User
    {
        $suffix = Str::lower(Str::random(8));
        $user = User::create([
            'full_name' => ucfirst($role) . ' ' . $suffix,
            'email' => "{$role}-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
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
            'status' => 'Active',
        ]);

        return $user;
    }

    public function test_non_super_admins_cannot_adjust_wallets(): void
    {
        $customer = $this->createUserWithWallet('customer', 50000);

        foreach (['admin', 'reseller', 'customer'] as $role) {
            Sanctum::actingAs($this->createUserWithWallet($role));

            $this->postJson('/api/v1/admin/wallets/adjust', [
                'user_id' => $customer->id,
                'direction' => 'credit',
                'amount_kobo' => 10000,
                'reason' => 'Unauthorized adjustment attempt',
            ], [
                'Idempotency-Key' => 'idem-' . Str::random(12),
            ])->assertStatus(403);
        }
    }

    public function test_idempotency_key_is_required(): void
    {
        $superAdmin = $this->createUserWithWallet('super_admin');
        $customer = $this->createUserWithWallet('customer', 50000);

        Sanctum::actingAs($superAdmin);

        $this->postJson('/api/v1/admin/wallets/adjust', [
            'user_id' => $customer->id,
            'direction' => 'credit',
            'amount_kobo' => 10000,
            'reason' => 'Missing idempotency key test',
        ])->assertStatus(400);
    }

    public function test_super_admin_can_credit_and_debit_customer_wallet_with_idempotency_and_audit_log(): void
    {
        $superAdmin = $this->createUserWithWallet('super_admin');
        $customer = $this->createUserWithWallet('customer', 50000);

        Sanctum::actingAs($superAdmin);
        $creditKey = 'adj-credit-' . Str::random(10);

        $res = $this->postJson('/api/v1/admin/wallets/adjust', [
            'user_id' => $customer->id,
            'direction' => 'credit',
            'amount_kobo' => 25000,
            'reason' => 'Manual reconciliation for transfer #1234',
        ], [
            'Idempotency-Key' => $creditKey,
        ]);

        $res->assertStatus(200)
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.wallet.available_balance_kobo', 75000)
            ->assertJsonPath('data.wallet.ledger_balance_kobo', 75000)
            ->assertJsonPath('data.transaction.direction', 'credit')
            ->assertJsonPath('data.transaction.source', WalletTransaction::SOURCE_ADMIN_ADJUSTMENT)
            ->assertJsonPath('data.transaction.balance_before_kobo', 50000)
            ->assertJsonPath('data.transaction.balance_after_kobo', 75000);

        // Replay with same Idempotency-Key must not double-credit.
        $replay = $this->postJson('/api/v1/admin/wallets/adjust', [
            'user_id' => $customer->id,
            'direction' => 'credit',
            'amount_kobo' => 25000,
            'reason' => 'Manual reconciliation for transfer #1234',
        ], [
            'Idempotency-Key' => $creditKey,
        ]);

        $replay->assertStatus(200);
        $this->assertSame(75000, (int) Wallet::where('user_id', $customer->id)->value('available_balance_kobo'));
        $this->assertSame(1, WalletTransaction::where('user_id', $customer->id)->count());

        // Debit within balance succeeds.
        $this->postJson('/api/v1/admin/wallets/adjust', [
            'target' => $customer->email,
            'direction' => 'debit',
            'amount_kobo' => 15000,
            'reason' => 'Reversal of duplicate manual credit #1234',
        ], [
            'Idempotency-Key' => 'adj-debit-' . Str::random(10),
        ])->assertStatus(200)
            ->assertJsonPath('data.wallet.available_balance_kobo', 60000);

        $this->assertDatabaseHas('audit_logs', [
            'actor_id' => $superAdmin->id,
            'action' => 'admin.wallet.adjusted',
            'entity_type' => 'wallet',
        ]);
    }

    public function test_debit_exceeding_balance_or_targeting_admin_is_rejected_safely(): void
    {
        $superAdmin = $this->createUserWithWallet('super_admin');
        $customer = $this->createUserWithWallet('customer', 10000);
        $otherAdmin = $this->createUserWithWallet('admin', 50000);

        Sanctum::actingAs($superAdmin);

        $this->postJson('/api/v1/admin/wallets/adjust', [
            'user_id' => $customer->id,
            'direction' => 'debit',
            'amount_kobo' => 50000,
            'reason' => 'Overdraft attempt should fail safely',
        ], [
            'Idempotency-Key' => 'adj-over-' . Str::random(10),
        ])->assertStatus(422);

        $this->assertSame(10000, (int) Wallet::where('user_id', $customer->id)->value('available_balance_kobo'));
        $this->assertSame(0, WalletTransaction::where('user_id', $customer->id)->count());

        $this->postJson('/api/v1/admin/wallets/adjust', [
            'user_id' => $otherAdmin->id,
            'direction' => 'credit',
            'amount_kobo' => 10000,
            'reason' => 'Adjusting admin account should be blocked',
        ], [
            'Idempotency-Key' => 'adj-adm-' . Str::random(10),
        ])->assertStatus(422);
    }
}
