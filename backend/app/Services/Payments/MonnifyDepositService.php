<?php

namespace App\Services\Payments;

use App\Exceptions\PaymentGatewayException;
use App\Exceptions\WalletSettlementException;
use App\Models\NotificationOutbox;
use App\Services\Notifications\NotificationOutboxService;
use App\Models\AuditLog;
use App\Models\Deposit;
use App\Models\Payment;
use App\Models\User;
use App\Models\VirtualAccount;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use RuntimeException;

class MonnifyDepositService
{
    private const REQUIRED_CURRENCY = 'NGN';

    /**
     * @var list<string>
     */
    private const ELIGIBLE_USER_STATUSES = [
        'active',
        'pending verification',
    ];

    public function __construct(
        private readonly MonnifyService $monnifyService,
    ) {}

    /**
     * @return array{
     *     configured: bool,
     *     environment: string,
     *     missing_configuration: list<string>,
     *     virtual_account: VirtualAccount|null
     * }
     */
    public function getDepositAccountStatus(User $user): array
    {
        $account = VirtualAccount::query()
            ->where('user_id', $user->id)
            ->where('provider', VirtualAccount::PROVIDER_MONNIFY)
            ->first();

        return [
            'configured' => $this->monnifyService->isConfigured(),
            'environment' => $this->monnifyService->environment(),
            'missing_configuration' => $this->monnifyService->missingConfigKeys(),
            'virtual_account' => $account,
        ];
    }

    public function assignVirtualAccount(User $user): VirtualAccount
    {
        $this->assertUserEligible($user);
        $wallet = $this->findActiveNgnWallet($user);

        $existing = VirtualAccount::query()
            ->where('user_id', $user->id)
            ->where('provider', VirtualAccount::PROVIDER_MONNIFY)
            ->first();

        if ($existing !== null) {
            return $existing;
        }

        if (! $this->monnifyService->isConfigured()) {
            throw new WalletSettlementException(
                'Dedicated virtual bank account assignment is awaiting Monnify sandbox credentials.',
                'monnify_not_configured',
                503,
            );
        }

        $accountReference = 'DMS-VA-' . strtoupper(substr(str_replace('-', '', (string) $user->id), 0, 12));
        $accountName = trim((string) $user->full_name) ?: ('SWIFTPAY ' . $accountReference);

        // External API call happens outside DB::transaction so row locks are never held across HTTP I/O.
        $reserved = $this->monnifyService->reserveVirtualAccount(
            accountReference: $accountReference,
            accountName: $accountName,
            customerEmail: (string) $user->email,
        );

        return DB::transaction(function () use ($user, $wallet, $reserved): VirtualAccount {
            $lockedExisting = VirtualAccount::query()
                ->where('user_id', $user->id)
                ->where('provider', VirtualAccount::PROVIDER_MONNIFY)
                ->lockForUpdate()
                ->first();

            if ($lockedExisting !== null) {
                return $lockedExisting;
            }

            $account = VirtualAccount::create([
                'user_id' => $user->id,
                'wallet_id' => $wallet->id,
                'provider' => VirtualAccount::PROVIDER_MONNIFY,
                'environment' => $this->monnifyService->environment(),
                'account_reference' => $reserved['account_reference'],
                'account_name' => $reserved['account_name'],
                'account_number' => $reserved['account_number'],
                'bank_name' => $reserved['bank_name'],
                'bank_code' => $reserved['bank_code'],
                'currency' => $reserved['currency'],
                'status' => VirtualAccount::STATUS_ACTIVE,
                'provider_metadata' => $reserved['raw'],
                'assigned_at' => CarbonImmutable::now(),
            ]);

            AuditLog::create([
                'actor_id' => $user->id,
                'action' => 'wallet.virtual_account.assigned',
                'entity_type' => VirtualAccount::class,
                'entity_id' => $account->id,
                'new_values' => [
                    'provider' => VirtualAccount::PROVIDER_MONNIFY,
                    'environment' => $account->environment,
                    'bank_name' => $account->bank_name,
                    'account_number_last4' => substr($account->account_number, -4),
                ],
            ]);

            return $account;
        });
    }

    /**
     * Initiate a trackable pending bank transfer deposit intent linked to the user's virtual account.
     * Wallet balance is never credited here; settlement occurs only after verified Monnify payment.
     *
     * @return array{deposit: Deposit, payment: Payment, virtual_account: VirtualAccount}
     */
    public function initiateBankTransferDeposit(User $user, int $amountKobo, string $idempotencyKey): array
    {
        $this->assertUserEligible($user);
        $wallet = $this->findActiveNgnWallet($user);

        $minKobo = max(100, (int) config('services.monnify.min_deposit_ngn', 100)) * 100;
        $maxKobo = max($minKobo, (int) config('services.monnify.max_deposit_ngn', 2000000) * 100);
        if ($amountKobo < $minKobo || $amountKobo > $maxKobo) {
            throw new WalletSettlementException(
                'Deposit amount is outside the allowed limits.',
                'invalid_amount',
                422,
            );
        }

        $virtualAccount = $this->assignVirtualAccount($user);
        if (strtolower(trim((string) $virtualAccount->status)) !== VirtualAccount::STATUS_ACTIVE) {
            throw new WalletSettlementException(
                'Your dedicated virtual account is not active.',
                'virtual_account_inactive',
                403,
            );
        }

        $depositReference = $this->generateUniqueReference('DMS-DEP', 'deposits');
        $paymentReference = $this->generateUniqueReference('DMS-MON', 'payments');

        return DB::transaction(function () use (
            $user,
            $wallet,
            $virtualAccount,
            $depositReference,
            $paymentReference,
            $amountKobo,
            $idempotencyKey,
        ): array {
            $deposit = Deposit::create([
                'reference' => $depositReference,
                'idempotency_key' => $idempotencyKey,
                'user_id' => $user->id,
                'wallet_id' => $wallet->id,
                'amount_kobo' => $amountKobo,
                'fee_kobo' => 0,
                'net_amount_kobo' => $amountKobo,
                'channel' => Deposit::CHANNEL_BANK_TRANSFER,
                'status' => Deposit::STATUS_PENDING,
                'gateway_reference' => $paymentReference,
                'note' => "Awaiting bank transfer to {$virtualAccount->bank_name} ({$virtualAccount->account_number})",
            ]);

            $payment = Payment::create([
                'reference' => $paymentReference,
                'user_id' => $user->id,
                'deposit_id' => $deposit->id,
                'gateway' => Payment::GATEWAY_MONNIFY,
                'amount_kobo' => $amountKobo,
                'currency' => self::REQUIRED_CURRENCY,
                'channel' => 'bank_transfer',
                'status' => Payment::STATUS_PENDING,
                'gateway_payload' => [
                    'account_reference' => $virtualAccount->account_reference,
                    'bank_name' => $virtualAccount->bank_name,
                    'account_number' => $virtualAccount->account_number,
                ],
            ]);

            return [
                'deposit' => $deposit,
                'payment' => $payment,
                'virtual_account' => $virtualAccount,
            ];
        });
    }

    /**
     * Re-verify a Monnify transaction server-side and atomically credit the user's wallet.
     *
     * @return array{
     *     settled: bool,
     *     already_settled: bool,
     *     deposit: Deposit,
     *     payment: Payment,
     *     wallet: Wallet,
     *     transaction: WalletTransaction|null
     * }
     */
    public function verifyAndSettleTransaction(
        string $transactionReference,
        ?string $expectedDepositReference = null,
        ?string $expectedUserId = null,
    ): array {
        $transactionReference = trim($transactionReference);
        if ($transactionReference === '') {
            throw new WalletSettlementException('Transaction reference is required.', 'invalid_reference', 422);
        }

        // Short-circuit already-settled transactions before hitting Monnify API.
        $existingLedger = WalletTransaction::query()
            ->where('reference', $transactionReference)
            ->first();

        if ($existingLedger !== null) {
            return $this->resolveExistingSettlement($existingLedger, $expectedUserId);
        }

        $verified = $this->monnifyService->verifyTransaction($transactionReference);

        return $this->settleVerifiedTransaction($verified, $expectedDepositReference, $expectedUserId);
    }

    /**
     * Atomically settle or reject a server-verified Monnify transaction.
     *
     * @param  array<string, mixed>  $verified
     * @return array{
     *     settled: bool,
     *     already_settled: bool,
     *     deposit: Deposit,
     *     payment: Payment,
     *     wallet: Wallet,
     *     transaction: WalletTransaction|null
     * }
     */
    public function settleVerifiedTransaction(
        array $verified,
        ?string $expectedDepositReference = null,
        ?string $expectedUserId = null,
    ): array {
        $transactionReference = trim((string) ($verified['transaction_reference'] ?? ''));
        $paymentReference = isset($verified['payment_reference']) ? trim((string) $verified['payment_reference']) : null;
        $paymentStatus = strtoupper(trim((string) ($verified['payment_status'] ?? '')));
        $currency = strtoupper(trim((string) ($verified['currency'] ?? 'NGN')));
        $amountKobo = (int) ($verified['amount_kobo'] ?? 0);
        $feeKobo = max(0, (int) ($verified['fee_kobo'] ?? 0));
        $netAmountKobo = max(0, $amountKobo - $feeKobo);
        $accountReference = isset($verified['account_reference']) ? trim((string) $verified['account_reference']) : null;

        if ($transactionReference === '') {
            throw new WalletSettlementException('Verified transaction reference is missing.', 'invalid_reference', 422);
        }

        if ($currency !== self::REQUIRED_CURRENCY) {
            throw new WalletSettlementException('Only NGN deposits are supported.', 'currency_mismatch', 422);
        }

        $settlement = DB::transaction(function () use (
            $transactionReference,
            $paymentReference,
            $paymentStatus,
            $currency,
            $amountKobo,
            $feeKobo,
            $netAmountKobo,
            $accountReference,
            $expectedDepositReference,
            $expectedUserId,
            $verified,
        ): array {
            $existingLedger = WalletTransaction::query()
                ->where('reference', $transactionReference)
                ->lockForUpdate()
                ->first();

            if ($existingLedger !== null) {
                return $this->resolveExistingSettlement($existingLedger, $expectedUserId);
            }

            $virtualAccount = $accountReference !== null && $accountReference !== ''
                ? VirtualAccount::query()
                    ->where('provider', VirtualAccount::PROVIDER_MONNIFY)
                    ->where('account_reference', $accountReference)
                    ->lockForUpdate()
                    ->first()
                : null;

            $deposit = $this->locateDepositForUpdate(
                transactionReference: $transactionReference,
                paymentReference: $paymentReference,
                expectedDepositReference: $expectedDepositReference,
            );

            $userId = $deposit?->user_id ?? $virtualAccount?->user_id;
            if ($userId === null) {
                throw new WalletSettlementException(
                    'Virtual account or deposit record not found for Monnify transaction.',
                    'account_not_found',
                    404,
                );
            }

            if ($expectedUserId !== null && $userId !== $expectedUserId) {
                throw new WalletSettlementException(
                    'Deposit does not belong to the authenticated user.',
                    'ownership_mismatch',
                    403,
                );
            }

            $user = User::query()->where('id', $userId)->lockForUpdate()->first();
            if ($user === null || ! in_array(strtolower(trim((string) $user->status)), self::ELIGIBLE_USER_STATUSES, true)) {
                throw new WalletSettlementException(
                    'User account is not eligible to receive wallet deposits.',
                    'user_not_eligible',
                    403,
                );
            }

            $wallet = Wallet::query()
                ->where('user_id', $user->id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null || strtolower(trim((string) $wallet->status)) !== 'active') {
                throw new WalletSettlementException(
                    'Wallet is not active and cannot receive deposits.',
                    'wallet_not_active',
                    403,
                );
            }

            // Handle failed / cancelled / expired verified payments without crediting the wallet.
            if (in_array($paymentStatus, ['FAILED', 'CANCELLED', 'EXPIRED'], true)) {
                $targetStatus = $paymentStatus === 'EXPIRED' ? Deposit::STATUS_EXPIRED : Deposit::STATUS_REJECTED;
                if ($deposit === null) {
                    $deposit = Deposit::create([
                        'reference' => $this->generateUniqueReference('DMS-DEP', 'deposits'),
                        'user_id' => $user->id,
                        'wallet_id' => $wallet->id,
                        'amount_kobo' => $amountKobo,
                        'fee_kobo' => $feeKobo,
                        'net_amount_kobo' => $netAmountKobo,
                        'channel' => Deposit::CHANNEL_BANK_TRANSFER,
                        'status' => $targetStatus,
                        'gateway_reference' => $transactionReference,
                        'note' => "Monnify reported status: {$paymentStatus}",
                    ]);
                } elseif ($deposit->status === Deposit::STATUS_PENDING) {
                    $deposit->forceFill([
                        'status' => $targetStatus,
                        'gateway_reference' => $transactionReference,
                        'note' => "Monnify reported status: {$paymentStatus}",
                    ])->save();
                }

                $payment = $this->upsertPaymentForDeposit(
                    deposit: $deposit,
                    reference: $transactionReference,
                    status: Payment::STATUS_FAILED,
                    amountKobo: $amountKobo,
                    currency: $currency,
                    paidAt: null,
                    payload: (array) ($verified['raw'] ?? []),
                );

                return [
                    'settled' => false,
                    'already_settled' => false,
                    'deposit' => $deposit,
                    'payment' => $payment,
                    'wallet' => $wallet,
                    'transaction' => null,
                ];
            }

            if ($paymentStatus !== 'PAID' || $netAmountKobo <= 0) {
                throw new WalletSettlementException(
                    "Monnify transaction status [{$paymentStatus}] is not settled.",
                    'payment_not_paid',
                    422,
                );
            }

            if ($deposit !== null && $deposit->status === Deposit::STATUS_APPROVED) {
                $existingPayment = Payment::query()->where('deposit_id', $deposit->id)->latest('created_at')->first();
                $existingTx = WalletTransaction::query()
                    ->where('wallet_id', $wallet->id)
                    ->where('reference', $deposit->gateway_reference ?? $deposit->reference)
                    ->first();

                if ($existingPayment !== null && $existingTx !== null) {
                    return [
                        'settled' => false,
                        'already_settled' => true,
                        'deposit' => $deposit,
                        'payment' => $existingPayment,
                        'wallet' => $wallet,
                        'transaction' => $existingTx,
                    ];
                }
            }

            $paidAt = isset($verified['paid_on']) && is_string($verified['paid_on']) && $verified['paid_on'] !== ''
                ? CarbonImmutable::parse($verified['paid_on'])
                : CarbonImmutable::now();

            if ($deposit === null) {
                $deposit = Deposit::create([
                    'reference' => $this->generateUniqueReference('DMS-DEP', 'deposits'),
                    'user_id' => $user->id,
                    'wallet_id' => $wallet->id,
                    'amount_kobo' => $amountKobo,
                    'fee_kobo' => $feeKobo,
                    'net_amount_kobo' => $netAmountKobo,
                    'channel' => Deposit::CHANNEL_BANK_TRANSFER,
                    'status' => Deposit::STATUS_APPROVED,
                    'gateway_reference' => $transactionReference,
                    'note' => 'Verified Monnify virtual account transfer',
                    'verified_at' => CarbonImmutable::now(),
                ]);
            } else {
                $deposit->forceFill([
                    'amount_kobo' => $amountKobo,
                    'fee_kobo' => $feeKobo,
                    'net_amount_kobo' => $netAmountKobo,
                    'status' => Deposit::STATUS_APPROVED,
                    'gateway_reference' => $transactionReference,
                    'note' => 'Verified Monnify virtual account transfer',
                    'verified_at' => CarbonImmutable::now(),
                ])->save();
            }

            $payment = $this->upsertPaymentForDeposit(
                deposit: $deposit,
                reference: $transactionReference,
                status: Payment::STATUS_SUCCESS,
                amountKobo: $amountKobo,
                currency: $currency,
                paidAt: $paidAt,
                payload: (array) ($verified['raw'] ?? []),
            );

            $balanceBefore = (int) $wallet->available_balance_kobo;
            $balanceAfter = $balanceBefore + $netAmountKobo;

            $wallet->forceFill([
                'available_balance_kobo' => $balanceAfter,
                'ledger_balance_kobo' => (int) $wallet->ledger_balance_kobo + $netAmountKobo,
            ])->save();

            $transaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $user->id,
                'reference' => $transactionReference,
                'direction' => WalletTransaction::DIRECTION_CREDIT,
                'source' => WalletTransaction::SOURCE_DEPOSIT_BANK_TRANSFER,
                'amount_kobo' => $netAmountKobo,
                'balance_before_kobo' => $balanceBefore,
                'balance_after_kobo' => $balanceAfter,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => "Monnify bank transfer deposit ({$deposit->reference})",
            ]);

            AuditLog::create([
                'actor_id' => $user->id,
                'action' => 'wallet.deposit.monnify_settled',
                'entity_type' => Deposit::class,
                'entity_id' => $deposit->id,
                'new_values' => [
                    'deposit_reference' => $deposit->reference,
                    'transaction_reference' => $transactionReference,
                    'amount_kobo' => $amountKobo,
                    'net_amount_kobo' => $netAmountKobo,
                ],
            ]);

            return [
                'settled' => true,
                'already_settled' => false,
                'deposit' => $deposit->fresh(),
                'payment' => $payment->fresh(),
                'wallet' => $wallet->fresh(),
                'transaction' => $transaction,
            ];
        });

        try {
            if (($settlement['settled'] ?? false) && ! ($settlement['already_settled'] ?? true)) {
                $deposit = $settlement['deposit'];
                $settledWallet = $settlement['wallet'];
                $user = User::query()->find($deposit->user_id);
                if ($user !== null && $user->email_verified_at !== null && trim((string) $user->email) !== '') {
                    app(NotificationOutboxService::class)->enqueueWalletDepositNotification(
                        user: $user,
                        depositReference: (string) $deposit->reference,
                        amountKobo: (int) ($deposit->net_amount_kobo ?: $deposit->amount_kobo),
                        channel: NotificationOutbox::CHANNEL_EMAIL,
                        balanceAfterKobo: (int) $settledWallet->available_balance_kobo,
                    );
                }
            }
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('Failed to enqueue Monnify deposit email.', [
                'error' => $e->getMessage(),
            ]);
        }

        return $settlement;
    }

    /**
     * @return array{
     *     settled: bool,
     *     already_settled: bool,
     *     deposit: Deposit,
     *     payment: Payment,
     *     wallet: Wallet,
     *     transaction: WalletTransaction
     * }
     */
    private function resolveExistingSettlement(WalletTransaction $ledger, ?string $expectedUserId): array
    {
        if ($expectedUserId !== null && $ledger->user_id !== $expectedUserId) {
            throw new WalletSettlementException(
                'Payment does not belong to the authenticated user.',
                'ownership_mismatch',
                403,
            );
        }

        $wallet = Wallet::query()->where('id', $ledger->wallet_id)->firstOrFail();
        $deposit = Deposit::query()
            ->where('user_id', $ledger->user_id)
            ->where('gateway_reference', $ledger->reference)
            ->firstOrFail();
        $payment = Payment::query()
            ->where('deposit_id', $deposit->id)
            ->latest('created_at')
            ->firstOrFail();

        return [
            'settled' => false,
            'already_settled' => true,
            'deposit' => $deposit,
            'payment' => $payment,
            'wallet' => $wallet,
            'transaction' => $ledger,
        ];
    }

    private function locateDepositForUpdate(
        string $transactionReference,
        ?string $paymentReference,
        ?string $expectedDepositReference,
    ): ?Deposit {
        if ($expectedDepositReference !== null && $expectedDepositReference !== '') {
            return Deposit::query()
                ->where('reference', $expectedDepositReference)
                ->lockForUpdate()
                ->first();
        }

        $byGateway = Deposit::query()
            ->where('gateway_reference', $transactionReference)
            ->lockForUpdate()
            ->first();
        if ($byGateway !== null) {
            return $byGateway;
        }

        if ($paymentReference !== null && $paymentReference !== '') {
            return Deposit::query()
                ->where(function ($query) use ($paymentReference): void {
                    $query->where('reference', $paymentReference)
                        ->orWhere('gateway_reference', $paymentReference);
                })
                ->lockForUpdate()
                ->first();
        }

        return null;
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function upsertPaymentForDeposit(
        Deposit $deposit,
        string $reference,
        string $status,
        int $amountKobo,
        string $currency,
        ?CarbonImmutable $paidAt,
        array $payload,
    ): Payment {
        $payment = Payment::query()
            ->where('deposit_id', $deposit->id)
            ->lockForUpdate()
            ->first();

        if ($payment !== null) {
            $payment->forceFill([
                'reference' => $reference,
                'gateway' => Payment::GATEWAY_MONNIFY,
                'amount_kobo' => $amountKobo,
                'currency' => $currency,
                'channel' => 'bank_transfer',
                'status' => $status,
                'paid_at' => $paidAt,
                'gateway_payload' => $payload,
            ])->save();

            return $payment;
        }

        return Payment::create([
            'reference' => $reference,
            'user_id' => $deposit->user_id,
            'deposit_id' => $deposit->id,
            'gateway' => Payment::GATEWAY_MONNIFY,
            'amount_kobo' => $amountKobo,
            'currency' => $currency,
            'channel' => 'bank_transfer',
            'status' => $status,
            'paid_at' => $paidAt,
            'gateway_payload' => $payload,
        ]);
    }

    private function assertUserEligible(User $user): void
    {
        if (! in_array(strtolower(trim((string) $user->status)), self::ELIGIBLE_USER_STATUSES, true)) {
            throw new WalletSettlementException(
                'Your account is not eligible to fund a wallet.',
                'user_not_eligible',
                403,
            );
        }
    }

    private function findActiveNgnWallet(User $user): Wallet
    {
        $wallet = Wallet::query()->where('user_id', $user->id)->first();
        if ($wallet === null) {
            throw new WalletSettlementException('Wallet not found.', 'wallet_not_found', 404);
        }

        if (strtolower(trim((string) $wallet->status)) !== 'active') {
            throw new WalletSettlementException(
                'Wallet is not active and cannot accept deposits.',
                'wallet_not_active',
                403,
            );
        }

        if (strtoupper(trim((string) $wallet->currency)) !== self::REQUIRED_CURRENCY) {
            throw new WalletSettlementException('Wallet currency must be NGN.', 'currency_mismatch', 422);
        }

        return $wallet;
    }

    private function generateUniqueReference(string $prefix, string $table): string
    {
        for ($attempt = 0; $attempt < 5; $attempt++) {
            $candidate = sprintf('%s-%s-%s', $prefix, now()->format('Ymd'), strtoupper(Str::random(8)));
            $exists = DB::table($table)->where('reference', $candidate)->exists();
            if (! $exists) {
                return $candidate;
            }
        }

        throw new RuntimeException('Unable to generate unique reference.');
    }
}
