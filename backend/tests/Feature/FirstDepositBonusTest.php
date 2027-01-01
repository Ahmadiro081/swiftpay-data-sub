<?php

namespace Tests\Feature;

use App\Models\Deposit;
use App\Models\Payment;
use App\Models\User;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\WalletLedgerService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class FirstDepositBonusTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));
    }

    private function createUserWithWallet(string $role = 'customer'): array
    {
        $suffix = Str::lower(Str::random(8));

        $user = User::create([
            'full_name' => 'Bonus Test User',
            'email' => "bonus-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => $role,
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => 'NGN',
            'available_balance_kobo' => 0,
            'ledger_balance_kobo' => 0,
            'locked_balance_kobo' => 0,
            'status' => 'active',
        ]);

        return compact('user', 'wallet');
    }

    private function createPendingPaystackDeposit(User $user, Wallet $wallet, int $amountKobo): Deposit
    {
        $suffix = Str::upper(Str::random(8));
        $reference = "PSK-BON-{$suffix}";

        $deposit = Deposit::create([
            'reference' => $reference,
            'idempotency_key' => 'idem-' . $suffix,
            'user_id' => $user->id,
            'wallet_id' => $wallet->id,
            'amount_kobo' => $amountKobo,
            'fee_kobo' => 0,
            'net_amount_kobo' => $amountKobo,
            'channel' => Deposit::CHANNEL_PAYSTACK,
            'status' => Deposit::STATUS_PENDING,
        ]);

        Payment::create([
            'reference' => $reference,
            'user_id' => $user->id,
            'deposit_id' => $deposit->id,
            'gateway' => Payment::GATEWAY_PAYSTACK,
            'access_code' => 'mock_access_' . $suffix,
            'authorization_url' => 'https://checkout.paystack.com/mock-' . $suffix,
            'amount_kobo' => $amountKobo,
            'currency' => 'NGN',
            'status' => Payment::STATUS_INITIALIZED,
        ]);

        return $deposit;
    }

    public function test_first_deposit_bonus_is_disabled_by_default(): void
    {
        $this->getJson('/api/v1/platform/status')
            ->assertOk()
            ->assertJsonPath('data.first_deposit_bonus_enabled', false);

        ['user' => $user, 'wallet' => $wallet] = $this->createUserWithWallet();
        $deposit = $this->createPendingPaystackDeposit($user, $wallet, 200000);

        /** @var WalletLedgerService $ledger */
        $ledger = $this->app->make(WalletLedgerService::class);
        $result = $ledger->settleVerifiedPaystackDeposit($deposit->reference, [
            'reference' => $deposit->reference,
            'status' => 'success',
            'amount_kobo' => 200000,
            'currency' => 'NGN',
            'channel' => 'card',
            'paid_at' => '2026-12-24T12:00:00.000Z',
        ]);

        $this->assertNull($result['bonus_transaction']);
        $this->assertSame(200000, $wallet->fresh()->available_balance_kobo);
        $this->assertSame(0, WalletTransaction::where('source', WalletTransaction::SOURCE_FIRST_DEPOSIT_BONUS)->count());
    }

    public function test_super_admin_can_enable_first_deposit_bonus_and_award_once_above_threshold(): void
    {
        ['user' => $superAdmin] = $this->createUserWithWallet('super_admin');
        Sanctum::actingAs($superAdmin);

        $this->patchJson('/api/v1/admin/settings', [
            'support_email' => 'support@swiftpaydatasub.com.ng',
            'support_phone' => '08146557980 / +234 812 778 8790',
            'electricity_service_fee' => 100,
            'cable_tv_service_fee' => 100,
            'maintenance_mode' => false,
            'first_deposit_bonus_enabled' => true,
            'first_deposit_min_ngn' => 1000,
            'first_deposit_bonus_ngn' => 50,
        ])
            ->assertOk()
            ->assertJsonPath('settings.first_deposit_bonus_enabled', true)
            ->assertJsonPath('settings.first_deposit_min_ngn', 1000)
            ->assertJsonPath('settings.first_deposit_bonus_ngn', 50);

        $this->getJson('/api/v1/platform/status')
            ->assertOk()
            ->assertJsonPath('data.first_deposit_bonus_enabled', true)
            ->assertJsonPath('data.first_deposit_min_ngn', 1000)
            ->assertJsonPath('data.first_deposit_bonus_ngn', 50);

        ['user' => $customer, 'wallet' => $wallet] = $this->createUserWithWallet('customer');
        /** @var WalletLedgerService $ledger */
        $ledger = $this->app->make(WalletLedgerService::class);

        // 1. Deposit below ₦1,000 minimum gets no bonus.
        $smallDeposit = $this->createPendingPaystackDeposit($customer, $wallet, 50000);
        $smallResult = $ledger->settleVerifiedPaystackDeposit($smallDeposit->reference, [
            'reference' => $smallDeposit->reference,
            'status' => 'success',
            'amount_kobo' => 50000,
            'currency' => 'NGN',
            'channel' => 'card',
            'paid_at' => '2026-12-24T12:05:00.000Z',
        ]);
        $this->assertNull($smallResult['bonus_transaction']);
        $this->assertSame(50000, $wallet->fresh()->available_balance_kobo);

        // 2. Subsequent deposit >= ₦1,000 after an earlier approved deposit does NOT get first-deposit bonus.
        $secondDeposit = $this->createPendingPaystackDeposit($customer, $wallet, 150000);
        $secondResult = $ledger->settleVerifiedPaystackDeposit($secondDeposit->reference, [
            'reference' => $secondDeposit->reference,
            'status' => 'success',
            'amount_kobo' => 150000,
            'currency' => 'NGN',
            'channel' => 'card',
            'paid_at' => '2026-12-24T12:06:00.000Z',
        ]);
        $this->assertNull($secondResult['bonus_transaction']);
        $this->assertSame(200000, $wallet->fresh()->available_balance_kobo);

        // 3. Brand-new user whose first deposit is >= ₦1,000 receives ₦50 (5000 kobo) bonus exactly once.
        ['user' => $freshUser, 'wallet' => $freshWallet] = $this->createUserWithWallet('customer');
        $qualifyingDeposit = $this->createPendingPaystackDeposit($freshUser, $freshWallet, 150000);
        $qualifyingResult = $ledger->settleVerifiedPaystackDeposit($qualifyingDeposit->reference, [
            'reference' => $qualifyingDeposit->reference,
            'status' => 'success',
            'amount_kobo' => 150000,
            'currency' => 'NGN',
            'channel' => 'card',
            'paid_at' => '2026-12-24T12:10:00.000Z',
        ]);
        $this->assertNotNull($qualifyingResult['bonus_transaction']);
        $this->assertSame(WalletTransaction::SOURCE_FIRST_DEPOSIT_BONUS, $qualifyingResult['bonus_transaction']->source);
        $this->assertSame(5000, $qualifyingResult['bonus_transaction']->amount_kobo);
        $this->assertSame(155000, $freshWallet->fresh()->available_balance_kobo);

        // 4. Second qualifying deposit for the same user does not award another bonus.
        $repeatDeposit = $this->createPendingPaystackDeposit($freshUser, $freshWallet, 200000);
        $repeatResult = $ledger->settleVerifiedPaystackDeposit($repeatDeposit->reference, [
            'reference' => $repeatDeposit->reference,
            'status' => 'success',
            'amount_kobo' => 200000,
            'currency' => 'NGN',
            'channel' => 'card',
            'paid_at' => '2026-12-24T12:15:00.000Z',
        ]);
        $this->assertNull($repeatResult['bonus_transaction']);
        $this->assertSame(355000, $freshWallet->fresh()->available_balance_kobo);
        $this->assertSame(1, WalletTransaction::where('user_id', $freshUser->id)->where('source', WalletTransaction::SOURCE_FIRST_DEPOSIT_BONUS)->count());
    }
}
