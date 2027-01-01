<?php

namespace Tests\Feature;

use App\Contracts\Integrations\PaymentGatewayInterface;
use App\Exceptions\WalletSettlementException;
use App\Models\Deposit;
use App\Models\Payment;
use App\Models\User;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\WalletLedgerService;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use LogicException;
use Tests\TestCase;

class WalletLedgerServiceTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        // Hard safety guard: never execute tests against live danmusa_data_sub.
        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();

        config()->set('services.paystack', [
            'base_url' => 'https://api.paystack.co',
            'public_key' => 'pk_test_isolated_unit_only',
            'secret_key' => 'sk_test_isolated_unit_only',
            'webhook_secret' => 'whsec_test_isolated_unit_only',
            'callback_url' => 'https://swiftpaydatasub.com.ng/wallet/callback',
            'currency' => 'NGN',
            'timeout' => 10,
        ]);
    }

    /**
     * Create isolated in-memory test fixtures (user, wallet, pending deposit, initialized payment).
     *
     * @return array{user: User, wallet: Wallet, deposit: Deposit, payment: Payment}
     */
    private function createFundingFixtures(array $overrides = []): array
    {
        $suffix = Str::lower(Str::random(8));
        $reference = $overrides['reference'] ?? ('DMS-DEP-' . strtoupper($suffix));
        $amountKobo = $overrides['amount_kobo'] ?? 50000;
        $feeKobo = $overrides['fee_kobo'] ?? 0;
        $netAmountKobo = $overrides['net_amount_kobo'] ?? ($amountKobo - $feeKobo);

        $user = User::create([
            'full_name' => $overrides['full_name'] ?? 'Isolated Test User',
            'email' => $overrides['email'] ?? "isolated-{$suffix}@danmusa.test",
            'phone' => $overrides['phone'] ?? ('080' . random_int(10000000, 99999999)),
            'password' => 'TestPass123!',
            'role' => 'customer',
            'status' => $overrides['user_status'] ?? 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);

        $wallet = Wallet::create([
            'user_id' => $user->id,
            'currency' => $overrides['wallet_currency'] ?? 'NGN',
            'available_balance_kobo' => $overrides['available_balance_kobo'] ?? 0,
            'ledger_balance_kobo' => $overrides['ledger_balance_kobo'] ?? 0,
            'locked_balance_kobo' => $overrides['locked_balance_kobo'] ?? 0,
            'status' => $overrides['wallet_status'] ?? 'active',
        ]);

        $deposit = Deposit::create([
            'reference' => $reference,
            'idempotency_key' => $overrides['idempotency_key'] ?? ('idem-' . $suffix),
            'user_id' => $user->id,
            'wallet_id' => $wallet->id,
            'amount_kobo' => $amountKobo,
            'fee_kobo' => $feeKobo,
            'net_amount_kobo' => $netAmountKobo,
            'channel' => $overrides['deposit_channel'] ?? Deposit::CHANNEL_PAYSTACK,
            'status' => $overrides['deposit_status'] ?? Deposit::STATUS_PENDING,
        ]);

        $payment = Payment::create([
            'reference' => $reference,
            'user_id' => $user->id,
            'deposit_id' => $deposit->id,
            'gateway' => $overrides['gateway'] ?? Payment::GATEWAY_PAYSTACK,
            'access_code' => 'mock_access_' . $suffix,
            'authorization_url' => 'https://checkout.paystack.com/mock-' . $suffix,
            'amount_kobo' => $overrides['payment_amount_kobo'] ?? $amountKobo,
            'currency' => $overrides['payment_currency'] ?? 'NGN',
            'status' => $overrides['payment_status'] ?? Payment::STATUS_INITIALIZED,
        ]);

        return compact('user', 'wallet', 'deposit', 'payment');
    }

    private function fakePaystackVerify(string $reference, array $dataOverrides = [], int $httpStatus = 200): void
    {
        $data = array_merge([
            'reference' => $reference,
            'status' => 'success',
            'amount' => 50000,
            'currency' => 'NGN',
            'channel' => 'card',
            'gateway_response' => 'Successful',
            'paid_at' => '2026-12-13T13:30:00.000Z',
            'customer' => [
                'email' => 'isolated@danmusa.test',
            ],
        ], $dataOverrides);

        Http::fake([
            'https://api.paystack.co/transaction/verify/' . rawurlencode($reference) => Http::response([
                'status' => true,
                'message' => 'Verification successful',
                'data' => $data,
            ], $httpStatus),
        ]);
    }

    public function test_successful_settlement_credits_wallet_atomically_without_changing_locked_balance(): void
    {
        $fixtures = $this->createFundingFixtures([
            'available_balance_kobo' => 15000,
            'ledger_balance_kobo' => 25000,
            'locked_balance_kobo' => 10000,
            'amount_kobo' => 50000,
        ]);

        $reference = $fixtures['payment']->reference;
        $this->fakePaystackVerify($reference, ['amount' => 50000, 'channel' => 'bank_transfer']);

        $service = $this->app->make(WalletLedgerService::class);
        $result = $service->verifyAndSettlePaystackDeposit($reference, $fixtures['user']->id);

        $this->assertTrue($result['settled']);
        $this->assertFalse($result['already_settled']);

        $wallet = $fixtures['wallet']->fresh();
        $this->assertSame(65000, $wallet->available_balance_kobo);
        $this->assertSame(75000, $wallet->ledger_balance_kobo);
        $this->assertSame(10000, $wallet->locked_balance_kobo);

        $deposit = $fixtures['deposit']->fresh();
        $this->assertSame(Deposit::STATUS_APPROVED, $deposit->status);
        $this->assertSame($reference, $deposit->gateway_reference);
        $this->assertNotNull($deposit->verified_at);

        $payment = $fixtures['payment']->fresh();
        $this->assertSame(Payment::STATUS_SUCCESS, $payment->status);
        $this->assertSame('bank_transfer', $payment->channel);
        $this->assertNotNull($payment->paid_at);
        $this->assertIsArray($payment->gateway_payload);

        $this->assertSame(1, WalletTransaction::count());
        $tx = $result['transaction'];
        $this->assertSame($wallet->id, $tx->wallet_id);
        $this->assertSame($fixtures['user']->id, $tx->user_id);
        $this->assertSame($reference, $tx->reference);
        $this->assertSame($deposit->idempotency_key, $tx->idempotency_key);
        $this->assertSame(WalletTransaction::DIRECTION_CREDIT, $tx->direction);
        $this->assertSame(WalletTransaction::SOURCE_DEPOSIT_PAYSTACK, $tx->source);
        $this->assertSame(50000, $tx->amount_kobo);
        $this->assertSame(15000, $tx->balance_before_kobo);
        $this->assertSame(65000, $tx->balance_after_kobo);
        $this->assertSame(WalletTransaction::STATUS_SUCCESSFUL, $tx->status);

        // Confirm ledger record remains immutable after creation.
        $this->expectException(LogicException::class);
        $tx->update(['amount_kobo' => 99999]);
    }

    public function test_pending_verification_account_and_fee_deduction_settle_net_kobo(): void
    {
        $fixtures = $this->createFundingFixtures([
            'user_status' => 'Pending Verification',
            'amount_kobo' => 100000,
            'fee_kobo' => 1500,
            'net_amount_kobo' => 98500,
        ]);

        $reference = $fixtures['payment']->reference;
        $this->fakePaystackVerify($reference, ['amount' => 100000]);

        $service = $this->app->make(WalletLedgerService::class);
        $result = $service->verifyAndSettlePaystackDeposit($reference, $fixtures['user']->id);

        $this->assertTrue($result['settled']);
        $this->assertSame(98500, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(98500, $fixtures['wallet']->fresh()->ledger_balance_kobo);
        $this->assertSame(98500, $result['transaction']->amount_kobo);
    }

    public function test_duplicate_settlement_from_repeated_verify_and_webhook_never_double_credits(): void
    {
        $fixtures = $this->createFundingFixtures(['amount_kobo' => 50000]);
        $reference = $fixtures['payment']->reference;
        $this->fakePaystackVerify($reference, ['amount' => 50000]);

        $service = $this->app->make(WalletLedgerService::class);

        // First settlement via verify path.
        $first = $service->verifyAndSettlePaystackDeposit($reference, $fixtures['user']->id);
        $this->assertTrue($first['settled']);
        $this->assertFalse($first['already_settled']);

        // Duplicate verify call — short-circuits without hitting Paystack again.
        $second = $service->verifyAndSettlePaystackDeposit($reference, $fixtures['user']->id);
        $this->assertFalse($second['settled']);
        $this->assertTrue($second['already_settled']);
        $this->assertSame($first['transaction']->id, $second['transaction']->id);
        Http::assertSentCount(1);

        // Duplicate webhook replay with verified payload — harmless no-op.
        $third = $service->settleVerifiedPaystackDeposit($reference, [
            'reference' => $reference,
            'status' => 'success',
            'amount_kobo' => 50000,
            'currency' => 'NGN',
            'channel' => 'card',
            'paid_at' => '2026-12-13T13:30:00.000Z',
        ]);
        $this->assertFalse($third['settled']);
        $this->assertTrue($third['already_settled']);
        $this->assertSame($first['transaction']->id, $third['transaction']->id);

        // Balance credited exactly once and single ledger entry exists.
        $wallet = $fixtures['wallet']->fresh();
        $this->assertSame(50000, $wallet->available_balance_kobo);
        $this->assertSame(50000, $wallet->ledger_balance_kobo);
        $this->assertSame(1, WalletTransaction::count());
    }

    public function test_amount_mismatch_is_rejected_without_crediting_wallet(): void
    {
        $fixtures = $this->createFundingFixtures(['amount_kobo' => 50000]);
        $reference = $fixtures['payment']->reference;
        $this->fakePaystackVerify($reference, ['amount' => 45000]);

        $service = $this->app->make(WalletLedgerService::class);

        try {
            $service->verifyAndSettlePaystackDeposit($reference, $fixtures['user']->id);
            $this->fail('Expected WalletSettlementException for amount mismatch.');
        } catch (WalletSettlementException $e) {
            $this->assertSame('amount_mismatch', $e->reasonCode);
            $this->assertSame(422, $e->httpStatus);
        }

        $this->assertSame(0, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(0, $fixtures['wallet']->fresh()->ledger_balance_kobo);
        $this->assertSame(Deposit::STATUS_PENDING, $fixtures['deposit']->fresh()->status);
        $this->assertSame(Payment::STATUS_INITIALIZED, $fixtures['payment']->fresh()->status);
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_currency_mismatch_is_rejected_without_crediting_wallet(): void
    {
        $fixtures = $this->createFundingFixtures(['amount_kobo' => 50000]);
        $reference = $fixtures['payment']->reference;
        $this->fakePaystackVerify($reference, ['amount' => 50000, 'currency' => 'USD']);

        $service = $this->app->make(WalletLedgerService::class);

        try {
            $service->verifyAndSettlePaystackDeposit($reference, $fixtures['user']->id);
            $this->fail('Expected WalletSettlementException for currency mismatch.');
        } catch (WalletSettlementException $e) {
            $this->assertSame('currency_mismatch', $e->reasonCode);
            $this->assertSame(422, $e->httpStatus);
        }

        $this->assertSame(0, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(Deposit::STATUS_PENDING, $fixtures['deposit']->fresh()->status);
        $this->assertSame(Payment::STATUS_INITIALIZED, $fixtures['payment']->fresh()->status);
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_failed_payment_from_gateway_is_rejected_without_crediting_wallet(): void
    {
        $fixtures = $this->createFundingFixtures(['amount_kobo' => 50000]);
        $reference = $fixtures['payment']->reference;
        $this->fakePaystackVerify($reference, ['amount' => 50000, 'status' => 'failed']);

        $service = $this->app->make(WalletLedgerService::class);

        try {
            $service->verifyAndSettlePaystackDeposit($reference, $fixtures['user']->id);
            $this->fail('Expected WalletSettlementException for failed payment.');
        } catch (WalletSettlementException $e) {
            $this->assertSame('gateway_status_not_success', $e->reasonCode);
            $this->assertSame(422, $e->httpStatus);
        }

        $this->assertSame(0, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(Deposit::STATUS_PENDING, $fixtures['deposit']->fresh()->status);
        $this->assertSame(Payment::STATUS_INITIALIZED, $fixtures['payment']->fresh()->status);
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_frozen_wallet_is_rejected_without_crediting(): void
    {
        $fixtures = $this->createFundingFixtures([
            'amount_kobo' => 50000,
            'wallet_status' => 'frozen',
        ]);
        $reference = $fixtures['payment']->reference;
        $this->fakePaystackVerify($reference, ['amount' => 50000]);

        $service = $this->app->make(WalletLedgerService::class);

        try {
            $service->verifyAndSettlePaystackDeposit($reference, $fixtures['user']->id);
            $this->fail('Expected WalletSettlementException for frozen wallet.');
        } catch (WalletSettlementException $e) {
            $this->assertSame('wallet_not_active', $e->reasonCode);
            $this->assertSame(403, $e->httpStatus);
        }

        $this->assertSame(0, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(Deposit::STATUS_PENDING, $fixtures['deposit']->fresh()->status);
        $this->assertSame(Payment::STATUS_INITIALIZED, $fixtures['payment']->fresh()->status);
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_suspended_user_account_is_rejected_without_crediting(): void
    {
        $fixtures = $this->createFundingFixtures([
            'amount_kobo' => 50000,
            'user_status' => 'Suspended',
        ]);
        $reference = $fixtures['payment']->reference;
        $this->fakePaystackVerify($reference, ['amount' => 50000]);

        $service = $this->app->make(WalletLedgerService::class);

        try {
            $service->verifyAndSettlePaystackDeposit($reference, $fixtures['user']->id);
            $this->fail('Expected WalletSettlementException for suspended account.');
        } catch (WalletSettlementException $e) {
            $this->assertSame('user_not_eligible', $e->reasonCode);
            $this->assertSame(403, $e->httpStatus);
        }

        $this->assertSame(0, $fixtures['wallet']->fresh()->available_balance_kobo);
        $this->assertSame(Deposit::STATUS_PENDING, $fixtures['deposit']->fresh()->status);
        $this->assertSame(Payment::STATUS_INITIALIZED, $fixtures['payment']->fresh()->status);
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_cross_user_ownership_mismatch_and_invalid_gateway_are_blocked_before_gateway_call(): void
    {
        $fixtures = $this->createFundingFixtures(['amount_kobo' => 50000]);
        $otherFixtures = $this->createFundingFixtures(['amount_kobo' => 20000, 'gateway' => 'other_gateway']);
        Http::fake();

        $service = $this->app->make(WalletLedgerService::class);

        try {
            $service->verifyAndSettlePaystackDeposit($fixtures['payment']->reference, $otherFixtures['user']->id);
            $this->fail('Expected ownership_mismatch.');
        } catch (WalletSettlementException $e) {
            $this->assertSame('ownership_mismatch', $e->reasonCode);
            $this->assertSame(403, $e->httpStatus);
        }

        try {
            $service->verifyAndSettlePaystackDeposit($otherFixtures['payment']->reference, $otherFixtures['user']->id);
            $this->fail('Expected invalid_gateway.');
        } catch (WalletSettlementException $e) {
            $this->assertSame('invalid_gateway', $e->reasonCode);
            $this->assertSame(422, $e->httpStatus);
        }

        Http::assertNothingSent();
        $this->assertSame(0, WalletTransaction::count());
    }

    public function test_concurrent_verify_and_webhook_interleaving_and_unique_constraints_prevent_double_credit(): void
    {
        $fixtures = $this->createFundingFixtures(['amount_kobo' => 75000]);
        $reference = $fixtures['payment']->reference;

        $verifiedPayload = [
            'reference' => $reference,
            'status' => 'success',
            'amount_kobo' => 75000,
            'currency' => 'NGN',
            'channel' => 'card',
            'gateway_response' => 'Successful',
            'paid_at' => '2026-12-13T13:35:00.000Z',
            'customer_email' => $fixtures['user']->email,
            'raw' => ['status' => true, 'data' => ['reference' => $reference, 'amount' => 75000]],
        ];

        $webhookResult = null;
        $serviceHolder = new \stdClass();
        $baselineTxLevel = DB::transactionLevel();

        // Simulate Paystack webhook completing settlement while verify API call is still in-flight.
        $racingGateway = new class($verifiedPayload, $reference, $webhookResult, $serviceHolder, $baselineTxLevel) implements PaymentGatewayInterface {
            public function __construct(
                private readonly array $payload,
                private readonly string $reference,
                private mixed &$webhookResult,
                private readonly \stdClass $serviceHolder,
                private readonly int $baselineTxLevel,
            ) {}

            public function gatewayName(): string
            {
                return Payment::GATEWAY_PAYSTACK;
            }

            public function initializeTransaction(
                string $email,
                int $amountKobo,
                string $reference,
                array $metadata = [],
                ?string $callbackUrl = null,
            ): array {
                throw new LogicException('Not used in this test.');
            }

            public function verifyTransaction(string $reference): array
            {
                // Assert WalletLedgerService did not open a DB transaction/lock during external gateway verification.
                if (DB::transactionLevel() !== $this->baselineTxLevel) {
                    throw new LogicException('DB transaction must not be open during external gateway verification.');
                }

                // Concurrent webhook arrives and settles first!
                $this->webhookResult = $this->serviceHolder->service->settleVerifiedPaystackDeposit(
                    $this->reference,
                    $this->payload,
                );

                return $this->payload;
            }

            public function isValidWebhookSignature(string $rawPayload, ?string $signature): bool
            {
                return true;
            }
        };

        $service = new WalletLedgerService($racingGateway);
        $serviceHolder->service = $service;

        $verifyResult = $service->verifyAndSettlePaystackDeposit($reference, $fixtures['user']->id);

        // Webhook won the race and settled once; verify call saw the committed state and became an idempotent no-op.
        $this->assertTrue($webhookResult['settled']);
        $this->assertFalse($webhookResult['already_settled']);
        $this->assertFalse($verifyResult['settled']);
        $this->assertTrue($verifyResult['already_settled']);
        $this->assertSame($webhookResult['transaction']->id, $verifyResult['transaction']->id);

        // Wallet credited strictly once.
        $wallet = $fixtures['wallet']->fresh();
        $this->assertSame(75000, $wallet->available_balance_kobo);
        $this->assertSame(75000, $wallet->ledger_balance_kobo);
        $this->assertSame(1, WalletTransaction::count());

        // Database unique constraint independently blocks duplicate ledger reference inserts.
        $this->expectException(QueryException::class);
        WalletTransaction::create([
            'wallet_id' => $wallet->id,
            'user_id' => $fixtures['user']->id,
            'reference' => $reference,
            'direction' => WalletTransaction::DIRECTION_CREDIT,
            'source' => WalletTransaction::SOURCE_DEPOSIT_PAYSTACK,
            'amount_kobo' => 75000,
            'balance_before_kobo' => 75000,
            'balance_after_kobo' => 150000,
            'status' => WalletTransaction::STATUS_SUCCESSFUL,
            'description' => 'Forced duplicate attempt',
        ]);
    }
}
