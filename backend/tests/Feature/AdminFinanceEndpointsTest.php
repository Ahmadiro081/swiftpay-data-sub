<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Deposit;
use App\Models\IdempotencyKey;
use App\Models\Payment;
use App\Models\User;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Models\Withdrawal;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class AdminFinanceEndpointsTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.paystack', [
            'base_url' => 'https://api.paystack.co',
            'public_key' => 'pk_test_admin_finance_feature',
            'secret_key' => 'sk_test_admin_finance_feature',
            'webhook_secret' => 'whsec_admin_finance_feature',
            'callback_url' => 'https://example.test/callback',
            'currency' => 'NGN',
            'timeout' => 5,
        ]);
    }

    /**
     * @return array{user: User, wallet: Wallet}
     */
    private function createUserWithWallet(string $role = 'customer', string $status = 'Active'): array
    {
        $suffix = Str::lower(Str::random(8));
        $user = User::create([
            'full_name' => 'Finance Test ' . $suffix,
            'email' => "finance-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'TestPass123!',
            'role' => $role,
            'status' => $status,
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

    /**
     * @return array{user: User, wallet: Wallet, deposit: Deposit, payment: Payment}
     */
    private function createPaystackDeposit(int $amountKobo = 50000, int $feeKobo = 1500): array
    {
        $owner = $this->createUserWithWallet();
        $reference = 'DMS-ADMIN-' . strtoupper(Str::random(10));

        $deposit = Deposit::create([
            'reference' => $reference,
            'idempotency_key' => 'deposit-' . Str::lower(Str::random(16)),
            'user_id' => $owner['user']->id,
            'wallet_id' => $owner['wallet']->id,
            'amount_kobo' => $amountKobo,
            'fee_kobo' => $feeKobo,
            'net_amount_kobo' => $amountKobo - $feeKobo,
            'channel' => Deposit::CHANNEL_PAYSTACK,
            'status' => Deposit::STATUS_PENDING,
            'note' => 'Feature test deposit',
        ]);

        $payment = Payment::create([
            'reference' => $reference,
            'user_id' => $owner['user']->id,
            'deposit_id' => $deposit->id,
            'gateway' => Payment::GATEWAY_PAYSTACK,
            'access_code' => 'secret-access-code-' . Str::random(8),
            'authorization_url' => 'https://checkout.paystack.com/secret-' . Str::random(8),
            'amount_kobo' => $amountKobo,
            'currency' => 'NGN',
            'status' => Payment::STATUS_INITIALIZED,
            'gateway_payload' => ['private_test_value' => 'must-not-be-serialized'],
        ]);

        return [
            'user' => $owner['user'],
            'wallet' => $owner['wallet'],
            'deposit' => $deposit,
            'payment' => $payment,
        ];
    }

    private function fakePaystackVerification(string $reference, int $amountKobo): void
    {
        Http::fake([
            'https://api.paystack.co/transaction/verify/' . rawurlencode($reference) => Http::response([
                'status' => true,
                'message' => 'Verification successful',
                'data' => [
                    'reference' => $reference,
                    'status' => 'success',
                    'amount' => $amountKobo,
                    'currency' => 'NGN',
                    'channel' => 'card',
                    'gateway_response' => 'Successful',
                    'paid_at' => '2026-12-16T12:00:00.000Z',
                    'customer' => ['email' => 'finance-test@danmusa.test'],
                ],
            ]),
        ]);
    }

    public function test_admin_can_list_and_inspect_deposits_without_gateway_secrets(): void
    {
        $admin = $this->createUserWithWallet('admin')['user'];
        $fixture = $this->createPaystackDeposit();
        $token = $admin->createToken('admin-finance-test')->plainTextToken;

        $this->withToken($token)
            ->getJson('/api/v1/admin/deposits?per_page=5')
            ->assertOk()
            ->assertJsonPath('data.items.0.id', $fixture['deposit']->id)
            ->assertJsonPath('data.items.0.reference', $fixture['deposit']->reference)
            ->assertJsonPath('data.items.0.can_reconcile', true)
            ->assertJsonPath('data.summary.total', 1)
            ->assertJsonPath('data.pagination.per_page', 5)
            ->assertJsonMissingPath('data.items.0.payment.access_code')
            ->assertJsonMissingPath('data.items.0.payment.authorization_url')
            ->assertJsonMissingPath('data.items.0.payment.gateway_payload');

        $this->withToken($token)
            ->getJson('/api/v1/admin/deposits/' . $fixture['deposit']->id)
            ->assertOk()
            ->assertJsonPath('data.deposit.id', $fixture['deposit']->id)
            ->assertJsonPath('data.deposit.payment.reference', $fixture['payment']->reference)
            ->assertJsonMissingPath('data.deposit.payment.access_code')
            ->assertJsonMissingPath('data.deposit.payment.authorization_url')
            ->assertJsonMissingPath('data.deposit.payment.gateway_payload')
            ->assertJsonMissingPath('data.deposit.idempotency_key');
    }

    public function test_admin_reconciliation_uses_mocked_paystack_and_credits_net_amount_once(): void
    {
        $admin = $this->createUserWithWallet('admin')['user'];
        $fixture = $this->createPaystackDeposit(50000, 1500);
        $this->fakePaystackVerification($fixture['payment']->reference, 50000);
        $token = $admin->createToken('admin-reconcile-test')->plainTextToken;

        $this->withToken($token)
            ->postJson(
                '/api/v1/admin/deposits/' . $fixture['deposit']->id . '/reconcile',
                ['reason' => 'Customer support verification'],
                ['Idempotency-Key' => 'admin-reconcile-success-1']
            )
            ->assertOk()
            ->assertJsonPath('data.settled', true)
            ->assertJsonPath('data.already_settled', false)
            ->assertJsonPath('data.audit_logged', true)
            ->assertJsonPath('data.deposit_status', Deposit::STATUS_APPROVED)
            ->assertJsonPath('data.payment_status', Payment::STATUS_SUCCESS)
            ->assertJsonPath('data.wallet.available_balance_kobo', 48500);

        $this->assertSame(48500, $fixture['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(48500, $fixture['wallet']->fresh()->ledger_balance_kobo);
        $this->assertSame(1, WalletTransaction::query()->where('reference', $fixture['payment']->reference)->count());
        $this->assertSame(1, AuditLog::query()->where('action', 'admin.deposit.reconciled')->count());
        Http::assertSentCount(1);
    }

    public function test_duplicate_reconciliation_replays_idempotently_and_never_credits_twice(): void
    {
        $admin = $this->createUserWithWallet('admin')['user'];
        $fixture = $this->createPaystackDeposit();
        $this->fakePaystackVerification($fixture['payment']->reference, 50000);
        $token = $admin->createToken('admin-reconcile-repeat-test')->plainTextToken;
        $path = '/api/v1/admin/deposits/' . $fixture['deposit']->id . '/reconcile';
        $payload = ['reason' => 'Repeat reconciliation test'];

        $this->withToken($token)
            ->postJson($path, $payload, ['Idempotency-Key' => 'admin-reconcile-repeat-1'])
            ->assertOk()
            ->assertJsonPath('data.settled', true);

        $this->withToken($token)
            ->postJson($path, $payload, ['Idempotency-Key' => 'admin-reconcile-repeat-1'])
            ->assertOk()
            ->assertHeader('Idempotency-Replayed', 'true')
            ->assertJsonPath('data.settled', true);

        $this->withToken($token)
            ->postJson($path, $payload, ['Idempotency-Key' => 'admin-reconcile-repeat-2'])
            ->assertOk()
            ->assertJsonPath('data.settled', false)
            ->assertJsonPath('data.already_settled', true)
            ->assertJsonPath('data.audit_logged', false);

        $this->assertSame(48500, $fixture['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(48500, $fixture['wallet']->fresh()->ledger_balance_kobo);
        $this->assertSame(1, WalletTransaction::query()->where('reference', $fixture['payment']->reference)->count());
        $this->assertSame(1, AuditLog::query()->where('action', 'admin.deposit.reconciled')->count());
        $this->assertSame(2, IdempotencyKey::query()->where('user_id', $admin->id)->count());
        Http::assertSentCount(1);
    }

    public function test_finance_endpoints_reject_unauthenticated_non_admin_and_suspended_users(): void
    {
        $depositId = (string) Str::uuid();
        $withdrawalId = (string) Str::uuid();
        $readPaths = [
            '/api/v1/admin/deposits',
            '/api/v1/admin/deposits/' . $depositId,
            '/api/v1/admin/withdrawals',
            '/api/v1/admin/withdrawals/' . $withdrawalId,
        ];

        foreach ($readPaths as $path) {
            $this->getJson($path)->assertUnauthorized();
        }
        $this->postJson('/api/v1/admin/deposits/' . $depositId . '/reconcile', [], [
            'Idempotency-Key' => 'unauthenticated-reconcile',
        ])->assertUnauthorized();

        foreach (['customer', 'reseller'] as $role) {
            $user = $this->createUserWithWallet($role)['user'];
            $token = $user->createToken('non-admin-finance-test')->plainTextToken;

            foreach ($readPaths as $path) {
                $this->withToken($token)->getJson($path)->assertForbidden();
            }
            $this->withToken($token)
                ->postJson('/api/v1/admin/deposits/' . $depositId . '/reconcile', [], [
                    'Idempotency-Key' => 'non-admin-' . $role,
                ])
                ->assertForbidden();
        }

        $suspendedAdmin = $this->createUserWithWallet('admin', 'Suspended')['user'];
        $suspendedToken = $suspendedAdmin->createToken('suspended-admin-finance-test')->plainTextToken;
        foreach ($readPaths as $path) {
            $this->withToken($suspendedToken)->getJson($path)->assertForbidden();
        }
        $this->withToken($suspendedToken)
            ->postJson('/api/v1/admin/deposits/' . $depositId . '/reconcile', [], [
                'Idempotency-Key' => 'suspended-admin-reconcile',
            ])
            ->assertForbidden();

        Http::assertNothingSent();
    }

    public function test_admin_can_list_and_inspect_withdrawals_but_processing_is_unavailable(): void
    {
        $admin = $this->createUserWithWallet('admin')['user'];
        $owner = $this->createUserWithWallet('reseller');
        $withdrawal = Withdrawal::create([
            'reference' => 'DMS-WDR-' . strtoupper(Str::random(10)),
            'idempotency_key' => 'withdrawal-secret-' . Str::random(8),
            'user_id' => $owner['user']->id,
            'wallet_id' => $owner['wallet']->id,
            'amount_kobo' => 75000,
            'fee_kobo' => 500,
            'bank_name' => 'Test Bank',
            'account_number' => '1234567890',
            'account_name' => 'Test Reseller',
            'status' => Withdrawal::STATUS_PENDING,
        ]);
        $token = $admin->createToken('admin-withdrawal-test')->plainTextToken;

        $this->withToken($token)
            ->getJson('/api/v1/admin/withdrawals')
            ->assertOk()
            ->assertJsonPath('data.items.0.id', $withdrawal->id)
            ->assertJsonPath('data.items.0.account_number_masked', '******7890')
            ->assertJsonPath('data.payout_workflow.enabled', false)
            ->assertJsonPath('data.payout_workflow.mode', 'monitoring_only')
            ->assertJsonMissingPath('data.items.0.account_number')
            ->assertJsonMissingPath('data.items.0.idempotency_key');

        $this->withToken($token)
            ->getJson('/api/v1/admin/withdrawals/' . $withdrawal->id)
            ->assertOk()
            ->assertJsonPath('data.withdrawal.id', $withdrawal->id)
            ->assertJsonPath('data.withdrawal.account_number_masked', '******7890')
            ->assertJsonPath('data.payout_workflow.enabled', false)
            ->assertJsonPath('data.payout_workflow.mode', 'monitoring_only')
            ->assertJsonMissingPath('data.withdrawal.account_number')
            ->assertJsonMissingPath('data.withdrawal.idempotency_key');

        $this->withToken($token)
            ->postJson('/api/v1/admin/withdrawals/' . $withdrawal->id . '/review', [
                'status' => Withdrawal::STATUS_APPROVED,
            ], ['Idempotency-Key' => 'withdrawal-review-unavailable'])
            ->assertNotFound();

        $this->assertSame(Withdrawal::STATUS_PENDING, $withdrawal->fresh()->status);
        $this->assertSame(0, WalletTransaction::query()->count());
        $this->assertSame(0, $owner['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(0, $owner['wallet']->fresh()->locked_balance_kobo);
        Http::assertNothingSent();
    }
}
