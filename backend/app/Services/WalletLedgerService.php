<?php

namespace App\Services;

use App\Contracts\Integrations\PaymentGatewayInterface;
use App\Exceptions\WalletSettlementException;
use App\Models\AuditLog;
use App\Models\CableTvOrder;
use App\Models\Deposit;
use App\Models\EducationPinOrder;
use App\Models\ElectricityOrder;
use App\Models\Payment;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\Notifications\NotificationOutboxService;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

class WalletLedgerService
{
    private const REQUIRED_CURRENCY = 'NGN';

    /**
     * Account statuses eligible to receive wallet credits.
     *
     * @var list<string>
     */
    private const ELIGIBLE_USER_STATUSES = [
        'active',
        'pending verification',
    ];

    public function __construct(
        private readonly PaymentGatewayInterface $paymentGateway,
    ) {}

    /**
     * Verify a Paystack transaction server-side and atomically settle the wallet deposit.
     *
     * Outbound gateway verification always runs outside any database transaction so
     * InnoDB row locks are never held across network I/O.
     *
     * @return array{
     *     settled: bool,
     *     already_settled: bool,
     *     payment: Payment,
     *     deposit: Deposit,
     *     wallet: Wallet,
     *     transaction: WalletTransaction
     * }
     */
    public function verifyAndSettlePaystackDeposit(string $reference, ?string $expectedUserId = null): array
    {
        $reference = trim($reference);
        if ($reference === '') {
            throw new WalletSettlementException(
                'Payment reference is required.',
                'invalid_reference',
                422,
            );
        }

        // Fast pre-flight validation before performing external Paystack network I/O.
        $existingPayment = Payment::query()->where('reference', $reference)->first();
        if ($existingPayment === null) {
            throw new WalletSettlementException(
                'Payment record not found.',
                'payment_not_found',
                404,
            );
        }

        if ($existingPayment->gateway !== Payment::GATEWAY_PAYSTACK) {
            throw new WalletSettlementException(
                'Payment gateway is not Paystack.',
                'invalid_gateway',
                422,
            );
        }

        if ($expectedUserId !== null && $existingPayment->user_id !== $expectedUserId) {
            throw new WalletSettlementException(
                'Payment does not belong to the authenticated user.',
                'ownership_mismatch',
                403,
            );
        }

        // Short-circuit duplicate settlement safely under locks without re-calling Paystack.
        if ($existingPayment->status === Payment::STATUS_SUCCESS) {
            return $this->resolveAlreadySettledPayment($reference, $expectedUserId);
        }

        if (! in_array($existingPayment->status, [Payment::STATUS_INITIALIZED, Payment::STATUS_PENDING], true)) {
            throw new WalletSettlementException(
                'Payment status is not eligible for settlement.',
                'ineligible_payment_status',
                422,
            );
        }

        // Server-side verification — never trust client-supplied status or amount.
        $verifiedPayload = $this->paymentGateway->verifyTransaction($reference);

        return $this->settleVerifiedPaystackDeposit($reference, $verifiedPayload, $expectedUserId);
    }

    /**
     * Atomically settle an already server-verified Paystack payment into the user's wallet.
     *
     * Acquires row locks in deterministic order (payments -> deposits -> wallets -> users)
     * inside DB::transaction() to prevent double credits and deadlocks under concurrency.
     *
     * @param  array<string, mixed>  $verifiedPayload
     * @return array{
     *     settled: bool,
     *     already_settled: bool,
     *     payment: Payment,
     *     deposit: Deposit,
     *     wallet: Wallet,
     *     transaction: WalletTransaction
     * }
     */
    public function settleVerifiedPaystackDeposit(
        string $reference,
        array $verifiedPayload,
        ?string $expectedUserId = null,
    ): array {
        $reference = trim($reference);
        if ($reference === '') {
            throw new WalletSettlementException(
                'Payment reference is required.',
                'invalid_reference',
                422,
            );
        }

        $settlement = DB::transaction(function () use ($reference, $verifiedPayload, $expectedUserId): array {
            // 1. Lock payment first.
            $payment = Payment::query()
                ->where('reference', $reference)
                ->lockForUpdate()
                ->first();

            if ($payment === null) {
                throw new WalletSettlementException(
                    'Payment record not found.',
                    'payment_not_found',
                    404,
                );
            }

            if ($payment->gateway !== Payment::GATEWAY_PAYSTACK) {
                throw new WalletSettlementException(
                    'Payment gateway is not Paystack.',
                    'invalid_gateway',
                    422,
                );
            }

            if ($expectedUserId !== null && $payment->user_id !== $expectedUserId) {
                throw new WalletSettlementException(
                    'Payment does not belong to the authenticated user.',
                    'ownership_mismatch',
                    403,
                );
            }

            if ($payment->deposit_id === null || $payment->deposit_id === '') {
                throw new WalletSettlementException(
                    'Payment is not linked to a deposit record.',
                    'deposit_missing',
                    422,
                );
            }

            // 2. Lock deposit second.
            $deposit = Deposit::query()
                ->where('id', $payment->deposit_id)
                ->lockForUpdate()
                ->first();

            if ($deposit === null) {
                throw new WalletSettlementException(
                    'Associated deposit record not found.',
                    'deposit_not_found',
                    404,
                );
            }

            if ($deposit->user_id !== $payment->user_id) {
                throw new WalletSettlementException(
                    'Payment and deposit user ownership mismatch.',
                    'ownership_mismatch',
                    403,
                );
            }

            if ($deposit->channel !== Deposit::CHANNEL_PAYSTACK) {
                throw new WalletSettlementException(
                    'Deposit channel is not Paystack.',
                    'invalid_deposit_channel',
                    422,
                );
            }

            // 3. Lock wallet third.
            $wallet = Wallet::query()
                ->where('id', $deposit->wallet_id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null || $wallet->user_id !== $payment->user_id) {
                throw new WalletSettlementException(
                    'Associated wallet not found or does not belong to payment user.',
                    'wallet_ownership_mismatch',
                    403,
                );
            }

            // 4. Duplicate-settlement protection (idempotent no-op for already-settled records).
            $existingTransaction = WalletTransaction::query()
                ->where('reference', $payment->reference)
                ->first();

            if (
                $existingTransaction !== null
                || $payment->status === Payment::STATUS_SUCCESS
                || $deposit->status === Deposit::STATUS_APPROVED
            ) {
                if (
                    $existingTransaction === null
                    || $existingTransaction->user_id !== $payment->user_id
                    || $existingTransaction->wallet_id !== $wallet->id
                ) {
                    throw new WalletSettlementException(
                        'Inconsistent settlement state detected for payment reference.',
                        'inconsistent_settlement_state',
                        409,
                    );
                }

                return [
                    'settled' => false,
                    'already_settled' => true,
                    'payment' => $payment,
                    'deposit' => $deposit,
                    'wallet' => $wallet,
                    'transaction' => $existingTransaction,
                ];
            }

            // 5. Validate payment and deposit statuses are eligible for settlement.
            if (! in_array($payment->status, [Payment::STATUS_INITIALIZED, Payment::STATUS_PENDING], true)) {
                throw new WalletSettlementException(
                    'Payment status is not eligible for settlement.',
                    'ineligible_payment_status',
                    422,
                );
            }

            if ($deposit->status !== Deposit::STATUS_PENDING) {
                throw new WalletSettlementException(
                    'Deposit status is not eligible for settlement.',
                    'ineligible_deposit_status',
                    422,
                );
            }

            // 6. Validate server-verified gateway payload.
            $verifiedReference = trim((string) ($verifiedPayload['reference'] ?? ''));
            if ($verifiedReference === '' || $verifiedReference !== $payment->reference) {
                throw new WalletSettlementException(
                    'Verified payment reference does not match stored payment reference.',
                    'reference_mismatch',
                    422,
                );
            }

            $verifiedStatus = strtolower(trim((string) ($verifiedPayload['status'] ?? '')));
            if ($verifiedStatus !== 'success') {
                throw new WalletSettlementException(
                    'Verified gateway payment status is not successful.',
                    'gateway_status_not_success',
                    422,
                );
            }

            $verifiedCurrency = strtoupper(trim((string) ($verifiedPayload['currency'] ?? '')));
            $paymentCurrency = strtoupper(trim((string) $payment->currency));
            $walletCurrency = strtoupper(trim((string) $wallet->currency));

            if (
                $verifiedCurrency !== self::REQUIRED_CURRENCY
                || $paymentCurrency !== self::REQUIRED_CURRENCY
                || $walletCurrency !== self::REQUIRED_CURRENCY
            ) {
                throw new WalletSettlementException(
                    'Payment currency must be NGN.',
                    'currency_mismatch',
                    422,
                );
            }

            $verifiedAmountKobo = $this->parseExactPositiveKobo($verifiedPayload['amount_kobo'] ?? null);
            $paymentAmountKobo = (int) $payment->amount_kobo;
            $depositAmountKobo = (int) $deposit->amount_kobo;
            $depositFeeKobo = (int) $deposit->fee_kobo;
            $depositNetAmountKobo = (int) $deposit->net_amount_kobo;

            if (
                $verifiedAmountKobo === null
                || $paymentAmountKobo <= 0
                || $depositAmountKobo <= 0
                || $verifiedAmountKobo !== $paymentAmountKobo
                || $verifiedAmountKobo !== $depositAmountKobo
            ) {
                throw new WalletSettlementException(
                    'Verified payment amount does not exactly match stored deposit amount in kobo.',
                    'amount_mismatch',
                    422,
                );
            }

            if (
                $depositFeeKobo < 0
                || $depositNetAmountKobo <= 0
                || $depositNetAmountKobo !== ($depositAmountKobo - $depositFeeKobo)
            ) {
                throw new WalletSettlementException(
                    'Stored deposit fee and net amount integrity check failed.',
                    'invalid_deposit_amounts',
                    422,
                );
            }

            // 7. Lock and validate user eligibility and wallet active status.
            $user = User::query()
                ->where('id', $payment->user_id)
                ->lockForUpdate()
                ->first();

            if ($user === null) {
                throw new WalletSettlementException(
                    'Payment user account not found.',
                    'user_not_found',
                    404,
                );
            }

            if (! in_array(strtolower(trim((string) $user->status)), self::ELIGIBLE_USER_STATUSES, true)) {
                throw new WalletSettlementException(
                    'User account is not eligible to receive wallet credits.',
                    'user_not_eligible',
                    403,
                );
            }

            if (strtolower(trim((string) $wallet->status)) !== 'active') {
                throw new WalletSettlementException(
                    'Wallet is not active and cannot receive credits.',
                    'wallet_not_active',
                    403,
                );
            }

            // 8. Credit wallet atomically without touching locked_balance_kobo.
            $balanceBeforeKobo = (int) $wallet->available_balance_kobo;
            $balanceAfterKobo = $balanceBeforeKobo + $depositNetAmountKobo;
            $ledgerAfterKobo = (int) $wallet->ledger_balance_kobo + $depositNetAmountKobo;

            $wallet->available_balance_kobo = $balanceAfterKobo;
            $wallet->ledger_balance_kobo = $ledgerAfterKobo;
            $wallet->save();

            // 9. Create exactly one immutable wallet ledger record.
            $transaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $payment->user_id,
                'reference' => $payment->reference,
                'idempotency_key' => $deposit->idempotency_key,
                'direction' => WalletTransaction::DIRECTION_CREDIT,
                'source' => WalletTransaction::SOURCE_DEPOSIT_PAYSTACK,
                'amount_kobo' => $depositNetAmountKobo,
                'balance_before_kobo' => $balanceBeforeKobo,
                'balance_after_kobo' => $balanceAfterKobo,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => sprintf('Wallet funding via Paystack (%s)', $payment->reference),
                'related_order_id' => null,
            ]);

            // 10. Finalize deposit and payment settlement states and timestamps.
            $now = CarbonImmutable::now();
            $paidAt = $this->parsePaidAt($verifiedPayload['paid_at'] ?? null, $now);

            $deposit->status = Deposit::STATUS_APPROVED;
            $deposit->gateway_reference = $payment->reference;
            $deposit->verified_at = $now;
            $deposit->save();

            $payment->status = Payment::STATUS_SUCCESS;
            $verifiedChannel = isset($verifiedPayload['channel']) ? trim((string) $verifiedPayload['channel']) : '';
            if ($verifiedChannel !== '') {
                $payment->channel = $verifiedChannel;
            }
            $payment->gateway_payload = \App\Services\Payments\PaystackService::sanitizeGatewayPayload(
                is_array($verifiedPayload['raw'] ?? null)
                    ? $verifiedPayload['raw']
                    : $verifiedPayload
            );
            $payment->paid_at = $paidAt;
            $payment->save();

            $bonusTransaction = $this->maybeAwardFirstDepositBonus(
                $wallet,
                (string) $payment->user_id,
                $depositNetAmountKobo,
                (string) $payment->reference,
            );

            return [
                'settled' => true,
                'already_settled' => false,
                'payment' => $payment->fresh(),
                'deposit' => $deposit->fresh(),
                'wallet' => $wallet->fresh(),
                'transaction' => $transaction,
                'bonus_transaction' => $bonusTransaction,
            ];
        }, 3);

        $this->enqueueDepositEmailSafely($settlement);

        return $settlement;
    }

    /**
     * Resolve an already-settled payment under row locks without external gateway calls.
     *
     * @return array{
     *     settled: bool,
     *     already_settled: bool,
     *     payment: Payment,
     *     deposit: Deposit,
     *     wallet: Wallet,
     *     transaction: WalletTransaction
     * }
     */
    private function resolveAlreadySettledPayment(string $reference, ?string $expectedUserId): array
    {
        return DB::transaction(function () use ($reference, $expectedUserId): array {
            $payment = Payment::query()
                ->where('reference', $reference)
                ->lockForUpdate()
                ->first();

            if ($payment === null) {
                throw new WalletSettlementException('Payment record not found.', 'payment_not_found', 404);
            }

            if ($expectedUserId !== null && $payment->user_id !== $expectedUserId) {
                throw new WalletSettlementException('Payment does not belong to the authenticated user.', 'ownership_mismatch', 403);
            }

            $deposit = Deposit::query()
                ->where('id', $payment->deposit_id)
                ->lockForUpdate()
                ->first();

            $wallet = $deposit !== null
                ? Wallet::query()->where('id', $deposit->wallet_id)->lockForUpdate()->first()
                : null;

            $transaction = WalletTransaction::query()
                ->where('reference', $payment->reference)
                ->first();

            if (
                $deposit === null
                || $wallet === null
                || $transaction === null
                || $deposit->user_id !== $payment->user_id
                || $wallet->user_id !== $payment->user_id
                || $transaction->user_id !== $payment->user_id
                || $transaction->wallet_id !== $wallet->id
            ) {
                throw new WalletSettlementException(
                    'Inconsistent settlement state detected for payment reference.',
                    'inconsistent_settlement_state',
                    409,
                );
            }

        return [
            'settled' => false,
            'already_settled' => true,
            'payment' => $payment,
            'deposit' => $deposit,
            'wallet' => $wallet,
            'transaction' => $transaction,
        ];
        }, 3);
    }

    /**
     * Verify and atomically settle an unsolicited Paystack Dedicated Virtual Account
     * (dedicated_nuban) bank transfer into the owning customer's wallet.
     *
     * @return array{
     *     settled: bool,
     *     already_settled: bool,
     *     payment: Payment,
     *     deposit: Deposit,
     *     wallet: Wallet,
     *     transaction: WalletTransaction
     * }
     */
    public function verifyAndSettlePaystackVirtualAccountDeposit(string $reference): array
    {
        $reference = trim($reference);
        if ($reference === '' || preg_match('/^[\x21-\x7E]{1,128}$/', $reference) !== 1) {
            throw new WalletSettlementException(
                'Payment reference is required.',
                'invalid_reference',
                422,
            );
        }

        $existingPayment = Payment::query()->where('reference', $reference)->first();
        if ($existingPayment !== null && $existingPayment->status === Payment::STATUS_SUCCESS) {
            return $this->resolveAlreadySettledPayment($reference, null);
        }

        // Always verify server-side with Paystack before crediting any wallet.
        $verifiedPayload = $this->paymentGateway->verifyTransaction($reference);

        $verifiedReference = trim((string) ($verifiedPayload['reference'] ?? ''));
        if ($verifiedReference === '' || $verifiedReference !== $reference) {
            throw new WalletSettlementException(
                'Verified payment reference does not match webhook reference.',
                'reference_mismatch',
                422,
            );
        }

        if (strtolower(trim((string) ($verifiedPayload['status'] ?? ''))) !== 'success') {
            throw new WalletSettlementException(
                'Verified gateway payment status is not successful.',
                'gateway_status_not_success',
                422,
            );
        }

        if (strtoupper(trim((string) ($verifiedPayload['currency'] ?? ''))) !== self::REQUIRED_CURRENCY) {
            throw new WalletSettlementException(
                'Payment currency must be NGN.',
                'currency_mismatch',
                422,
            );
        }

        $verifiedAmountKobo = $this->parseExactPositiveKobo($verifiedPayload['amount_kobo'] ?? null);
        if ($verifiedAmountKobo === null) {
            throw new WalletSettlementException(
                'Verified payment amount must be a positive integer in kobo.',
                'invalid_amount',
                422,
            );
        }

        $rawData = is_array($verifiedPayload['raw']['data'] ?? null) ? $verifiedPayload['raw']['data'] : [];
        $authorization = is_array($rawData['authorization'] ?? null) ? $rawData['authorization'] : [];
        $receiverAccountNumber = trim((string) ($authorization['receiver_bank_account_number'] ?? ''));

        if ($receiverAccountNumber === '') {
            throw new WalletSettlementException(
                'Verified Paystack transaction is missing receiver dedicated account number.',
                'virtual_account_missing',
                422,
            );
        }

        $account = \App\Models\VirtualAccount::query()
            ->where('provider', \App\Models\VirtualAccount::PROVIDER_PAYSTACK)
            ->where('account_number', $receiverAccountNumber)
            ->first();

        if ($account === null) {
            throw new WalletSettlementException(
                'Dedicated virtual account number not recognized.',
                'virtual_account_not_found',
                404,
            );
        }

        if ($account->status !== \App\Models\VirtualAccount::STATUS_ACTIVE) {
            throw new WalletSettlementException(
                'Dedicated virtual account is not active.',
                'virtual_account_inactive',
                422,
            );
        }

        $verifiedCustomer = is_array($rawData['customer'] ?? null) ? $rawData['customer'] : [];
        $verifiedCustomerCode = trim((string) ($verifiedCustomer['customer_code'] ?? ''));
        $verifiedCustomerEmail = strtolower(trim((string) ($verifiedPayload['customer_email'] ?? ($verifiedCustomer['email'] ?? ''))));

        $settlement = DB::transaction(function () use (
            $reference,
            $account,
            $verifiedAmountKobo,
            $verifiedPayload,
            $verifiedCustomerCode,
            $verifiedCustomerEmail,
            $receiverAccountNumber,
        ): array {
            $lockedAccount = \App\Models\VirtualAccount::query()
                ->where('id', $account->id)
                ->lockForUpdate()
                ->firstOrFail();

            $wallet = Wallet::query()
                ->where('id', $lockedAccount->wallet_id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null || $wallet->user_id !== $lockedAccount->user_id) {
                throw new WalletSettlementException(
                    'Associated wallet not found or does not belong to virtual account owner.',
                    'wallet_ownership_mismatch',
                    403,
                );
            }

            $user = User::query()
                ->where('id', $lockedAccount->user_id)
                ->lockForUpdate()
                ->first();

            if ($user === null) {
                throw new WalletSettlementException('Virtual account owner not found.', 'user_not_found', 404);
            }

            if (
                $verifiedCustomerCode !== ''
                && $user->paystack_customer_code !== null
                && $user->paystack_customer_code !== ''
                && $user->paystack_customer_code !== $verifiedCustomerCode
            ) {
                throw new WalletSettlementException(
                    'Paystack customer code does not match virtual account owner.',
                    'ownership_mismatch',
                    403,
                );
            }

            if ($verifiedCustomerEmail !== '' && strtolower(trim((string) $user->email)) !== $verifiedCustomerEmail) {
                throw new WalletSettlementException(
                    'Paystack customer email does not match virtual account owner.',
                    'ownership_mismatch',
                    403,
                );
            }

            if (! in_array(strtolower(trim((string) $user->status)), self::ELIGIBLE_USER_STATUSES, true)) {
                throw new WalletSettlementException(
                    'User account is not eligible to receive wallet credits.',
                    'user_not_eligible',
                    403,
                );
            }

            if (strtolower(trim((string) $wallet->status)) !== 'active') {
                throw new WalletSettlementException(
                    'Wallet is not active and cannot receive credits.',
                    'wallet_not_active',
                    403,
                );
            }

            if (strtoupper(trim((string) $wallet->currency)) !== self::REQUIRED_CURRENCY) {
                throw new WalletSettlementException('Wallet currency must be NGN.', 'currency_mismatch', 422);
            }

            // Duplicate-credit protection under locks.
            $existingTx = WalletTransaction::query()->where('reference', $reference)->first();
            $existingPay = Payment::query()->where('reference', $reference)->first();
            if ($existingTx !== null || ($existingPay !== null && $existingPay->status === Payment::STATUS_SUCCESS)) {
                $existingDeposit = $existingPay?->deposit_id
                    ? Deposit::query()->where('id', $existingPay->deposit_id)->first()
                    : Deposit::query()->where('gateway_reference', $reference)->first();

                if ($existingTx === null || $existingPay === null || $existingDeposit === null) {
                    throw new WalletSettlementException(
                        'Inconsistent settlement state detected for Paystack virtual account reference.',
                        'inconsistent_settlement_state',
                        409,
                    );
                }

                return [
                    'settled' => false,
                    'already_settled' => true,
                    'payment' => $existingPay,
                    'deposit' => $existingDeposit,
                    'wallet' => $wallet,
                    'transaction' => $existingTx,
                ];
            }

            $now = CarbonImmutable::now();
            $paidAt = $this->parsePaidAt($verifiedPayload['paid_at'] ?? null, $now);

            $balanceBeforeKobo = (int) $wallet->available_balance_kobo;
            $balanceAfterKobo = $balanceBeforeKobo + $verifiedAmountKobo;
            $ledgerAfterKobo = (int) $wallet->ledger_balance_kobo + $verifiedAmountKobo;

            $wallet->available_balance_kobo = $balanceAfterKobo;
            $wallet->ledger_balance_kobo = $ledgerAfterKobo;
            $wallet->save();

            $depositReference = 'SWP-DEP-' . $now->format('Ymd') . '-' . strtoupper(Str::random(10));
            $deposit = Deposit::create([
                'reference' => $depositReference,
                'idempotency_key' => 'psk-dva-' . substr(hash('sha256', $reference), 0, 32),
                'user_id' => $user->id,
                'wallet_id' => $wallet->id,
                'amount_kobo' => $verifiedAmountKobo,
                'fee_kobo' => 0,
                'net_amount_kobo' => $verifiedAmountKobo,
                'channel' => Deposit::CHANNEL_BANK_TRANSFER,
                'status' => Deposit::STATUS_APPROVED,
                'gateway_reference' => $reference,
                'note' => sprintf('Paystack DVA transfer (%s)', $lockedAccount->bank_name),
                'verified_at' => $now,
            ]);

            $sanitizedPayload = \App\Services\Payments\PaystackService::sanitizeGatewayPayload(
                is_array($verifiedPayload['raw'] ?? null) ? $verifiedPayload['raw'] : $verifiedPayload
            );
            $sanitizedPayload['data']['bank_name'] = $lockedAccount->bank_name;
            $sanitizedPayload['data']['account_number'] = $receiverAccountNumber;
            $sanitizedPayload['data']['account_reference'] = $lockedAccount->account_reference;

            $payment = Payment::create([
                'reference' => $reference,
                'user_id' => $user->id,
                'deposit_id' => $deposit->id,
                'gateway' => Payment::GATEWAY_PAYSTACK,
                'amount_kobo' => $verifiedAmountKobo,
                'currency' => self::REQUIRED_CURRENCY,
                'channel' => trim((string) ($verifiedPayload['channel'] ?? '')) ?: 'dedicated_nuban',
                'status' => Payment::STATUS_SUCCESS,
                'gateway_payload' => $sanitizedPayload,
                'paid_at' => $paidAt,
            ]);

            $transaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $user->id,
                'reference' => $reference,
                'idempotency_key' => $deposit->idempotency_key,
                'direction' => WalletTransaction::DIRECTION_CREDIT,
                'source' => WalletTransaction::SOURCE_DEPOSIT_PAYSTACK,
                'amount_kobo' => $verifiedAmountKobo,
                'balance_before_kobo' => $balanceBeforeKobo,
                'balance_after_kobo' => $balanceAfterKobo,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => sprintf('Wallet funding via Paystack DVA (%s)', $reference),
                'related_order_id' => null,
            ]);

            AuditLog::create([
                'actor_id' => $user->id,
                'action' => 'wallet.deposit.paystack_dva_settled',
                'entity_type' => Deposit::class,
                'entity_id' => $deposit->id,
                'new_values' => [
                    'deposit_reference' => $deposit->reference,
                    'payment_reference' => $reference,
                    'amount_kobo' => $verifiedAmountKobo,
                    'bank_name' => $lockedAccount->bank_name,
                    'account_number_last4' => substr($receiverAccountNumber, -4),
                ],
            ]);

            $bonusTransaction = $this->maybeAwardFirstDepositBonus(
                $wallet,
                (string) $user->id,
                $verifiedAmountKobo,
                $reference,
            );

            return [
                'settled' => true,
                'already_settled' => false,
                'payment' => $payment,
                'deposit' => $deposit,
                'wallet' => $wallet->fresh(),
                'transaction' => $transaction,
                'bonus_transaction' => $bonusTransaction,
            ];
        }, 3);

        $this->enqueueDepositEmailSafely($settlement);

        return $settlement;
    }

    /**
     * Best-effort outbox enqueue for settled deposits. Never throws to callers or webhooks.
     *
     * @param  array<string, mixed>  $settlement
     */
    private function enqueueDepositEmailSafely(array $settlement): void
    {
        try {
            if (! ($settlement['settled'] ?? false) || ($settlement['already_settled'] ?? true)) {
                return;
            }
            $deposit = $settlement['deposit'] ?? null;
            $wallet = $settlement['wallet'] ?? null;
            if (! $deposit instanceof Deposit || ! $wallet instanceof Wallet) {
                return;
            }
            $user = User::query()->find($deposit->user_id);
            if ($user === null || $user->email_verified_at === null || trim((string) $user->email) === '') {
                return;
            }

            app(NotificationOutboxService::class)->enqueueWalletDepositNotification(
                user: $user,
                depositReference: (string) $deposit->reference,
                amountKobo: (int) ($deposit->net_amount_kobo ?: $deposit->amount_kobo),
                channel: \App\Models\NotificationOutbox::CHANNEL_EMAIL,
                balanceAfterKobo: (int) $wallet->available_balance_kobo,
            );
        } catch (Throwable $e) {
            Log::warning('Failed to enqueue deposit confirmation email.', [
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * Award a one-time welcome bonus on the user's first qualifying deposit when enabled by Super Admin.
     * Must be called inside the deposit settlement transaction while holding the locked wallet row.
     */
    private function maybeAwardFirstDepositBonus(
        Wallet $lockedWallet,
        string $userId,
        int $depositNetAmountKobo,
        string $depositReference,
    ): ?WalletTransaction {
        $settings = app(\App\Services\Operations\PlatformSettingsService::class)->get();
        if (! $settings['first_deposit_bonus_enabled']) {
            return null;
        }

        $bonusKobo = ((int) $settings['first_deposit_bonus_ngn']) * 100;
        $minDepositKobo = ((int) $settings['first_deposit_min_ngn']) * 100;
        if ($bonusKobo <= 0 || $depositNetAmountKobo < $minDepositKobo) {
            return null;
        }

        $alreadyAwarded = WalletTransaction::query()
            ->where('user_id', $userId)
            ->where('source', WalletTransaction::SOURCE_FIRST_DEPOSIT_BONUS)
            ->exists();
        if ($alreadyAwarded) {
            return null;
        }

        // Only award on the user's first approved deposit.
        $approvedDepositCount = Deposit::query()
            ->where('user_id', $userId)
            ->where('status', Deposit::STATUS_APPROVED)
            ->count();
        if ($approvedDepositCount > 1) {
            return null;
        }

        $beforeKobo = (int) $lockedWallet->available_balance_kobo;
        $afterKobo = $beforeKobo + $bonusKobo;
        $lockedWallet->available_balance_kobo = $afterKobo;
        $lockedWallet->ledger_balance_kobo = (int) $lockedWallet->ledger_balance_kobo + $bonusKobo;
        $lockedWallet->save();

        return WalletTransaction::create([
            'wallet_id' => $lockedWallet->id,
            'user_id' => $userId,
            'reference' => 'BON-' . $depositReference,
            'idempotency_key' => null,
            'direction' => WalletTransaction::DIRECTION_CREDIT,
            'source' => WalletTransaction::SOURCE_FIRST_DEPOSIT_BONUS,
            'amount_kobo' => $bonusKobo,
            'balance_before_kobo' => $beforeKobo,
            'balance_after_kobo' => $afterKobo,
            'status' => WalletTransaction::STATUS_SUCCESSFUL,
            'description' => sprintf('Welcome first-deposit bonus (%s)', $depositReference),
            'related_order_id' => null,
        ]);
    }

    /**
     * Atomically validate eligibility and balance, debit the user's available wallet balance,
     * create a Pending VtuOrder, and write the immutable debit WalletTransaction.
     *
     * Never allows negative available or ledger balances and never touches locked_balance_kobo.
     *
     * @param  array{
     *     reference: string,
     *     idempotency_key: ?string,
     *     product_id: ?string,
     *     service: string,
     *     network: ?string,
     *     recipient: string,
     *     amount_kobo: int,
     *     fee_kobo: int,
     *     total_charged_kobo: int,
     *     reseller_margin_kobo?: int,
     *     description: string,
     *     metadata?: array<string, mixed>
     * }  $orderData
     * @return array{order: VtuOrder, wallet: Wallet, transaction: WalletTransaction}
     */
    public function debitForVtuOrder(User $user, array $orderData): array
    {
        $reference = trim((string) ($orderData['reference'] ?? ''));
        $service = strtolower(trim((string) ($orderData['service'] ?? '')));
        $amountKobo = (int) ($orderData['amount_kobo'] ?? 0);
        $feeKobo = (int) ($orderData['fee_kobo'] ?? 0);
        $totalChargedKobo = (int) ($orderData['total_charged_kobo'] ?? 0);

        if ($reference === '') {
            throw new WalletSettlementException('VTU order reference is required.', 'invalid_reference', 422);
        }

        if (! in_array($service, [VtuOrder::SERVICE_AIRTIME, VtuOrder::SERVICE_DATA], true)) {
            throw new WalletSettlementException('Unsupported VTU order service.', 'invalid_service', 422);
        }

        if ($amountKobo <= 0 || $feeKobo < 0 || $totalChargedKobo <= 0 || $totalChargedKobo !== ($amountKobo + $feeKobo)) {
            throw new WalletSettlementException('Invalid VTU order monetary amounts.', 'invalid_order_amounts', 422);
        }

        return DB::transaction(function () use ($user, $orderData, $reference, $service, $amountKobo, $feeKobo, $totalChargedKobo): array {
            // 1. Lock user and validate account eligibility.
            $lockedUser = User::query()
                ->where('id', $user->id)
                ->lockForUpdate()
                ->first();

            if ($lockedUser === null) {
                throw new WalletSettlementException('User account not found.', 'user_not_found', 404);
            }

            if (! in_array(strtolower(trim((string) $lockedUser->status)), self::ELIGIBLE_USER_STATUSES, true)) {
                throw new WalletSettlementException(
                    'Your account is not eligible to perform wallet purchases.',
                    'user_not_eligible',
                    403,
                );
            }

            // 2. Lock wallet and validate active NGN status.
            $wallet = Wallet::query()
                ->where('user_id', $lockedUser->id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null) {
                throw new WalletSettlementException('Wallet not found.', 'wallet_not_found', 404);
            }

            if (strtolower(trim((string) $wallet->status)) !== 'active') {
                throw new WalletSettlementException(
                    'Wallet is not active and cannot be debited.',
                    'wallet_not_active',
                    403,
                );
            }

            if (strtoupper(trim((string) $wallet->currency)) !== self::REQUIRED_CURRENCY) {
                throw new WalletSettlementException('Wallet currency must be NGN.', 'currency_mismatch', 422);
            }

            // 3. Guard against duplicate debit reference.
            if (
                VtuOrder::query()->where('reference', $reference)->exists()
                || WalletTransaction::query()->where('reference', $reference)->exists()
            ) {
                throw new WalletSettlementException(
                    'Order reference has already been debited.',
                    'duplicate_order_reference',
                    409,
                );
            }

            // 4. Enforce non-negative balance invariant under row lock.
            $balanceBeforeKobo = (int) $wallet->available_balance_kobo;
            $ledgerBeforeKobo = (int) $wallet->ledger_balance_kobo;

            if ($balanceBeforeKobo < $totalChargedKobo || $ledgerBeforeKobo < $totalChargedKobo) {
                throw new WalletSettlementException(
                    'Insufficient wallet balance.',
                    'insufficient_balance',
                    422,
                );
            }

            $balanceAfterKobo = $balanceBeforeKobo - $totalChargedKobo;
            $ledgerAfterKobo = $ledgerBeforeKobo - $totalChargedKobo;

            $wallet->available_balance_kobo = $balanceAfterKobo;
            $wallet->ledger_balance_kobo = $ledgerAfterKobo;
            $wallet->save();

            // 5. Create Pending VTU order.
            $order = VtuOrder::create([
                'reference' => $reference,
                'idempotency_key' => $orderData['idempotency_key'] ?? null,
                'user_id' => $lockedUser->id,
                'product_id' => $orderData['product_id'] ?? null,
                'service' => $service,
                'network' => $orderData['network'] ?? null,
                'recipient' => (string) $orderData['recipient'],
                'amount_kobo' => $amountKobo,
                'fee_kobo' => $feeKobo,
                'total_charged_kobo' => $totalChargedKobo,
                'reseller_margin_kobo' => max(0, (int) ($orderData['reseller_margin_kobo'] ?? 0)),
                'status' => VtuOrder::STATUS_PENDING,
                'provider_reference' => null,
                'metadata' => is_array($orderData['metadata'] ?? null) ? $orderData['metadata'] : [],
                'completed_at' => null,
            ]);

            // 6. Create single immutable debit ledger record linked to order.
            $source = $service === VtuOrder::SERVICE_AIRTIME
                ? WalletTransaction::SOURCE_VTU_AIRTIME
                : WalletTransaction::SOURCE_VTU_DATA;

            $transaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $lockedUser->id,
                'reference' => $order->reference,
                'idempotency_key' => $order->idempotency_key,
                'direction' => WalletTransaction::DIRECTION_DEBIT,
                'source' => $source,
                'amount_kobo' => $totalChargedKobo,
                'balance_before_kobo' => $balanceBeforeKobo,
                'balance_after_kobo' => $balanceAfterKobo,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => (string) $orderData['description'],
                'related_order_id' => $order->id,
            ]);

            return [
                'order' => $order->fresh(),
                'wallet' => $wallet->fresh(),
                'transaction' => $transaction,
            ];
        }, 3);
    }

    /**
     * Atomically mark a Pending VTU order as Successful (idempotent on duplicate calls).
     *
     * @param  array<string, mixed>  $sanitizedMetadata
     * @return array{updated: bool, already_finalized: bool, order: VtuOrder}
     */
    public function finalizeVtuOrderSuccess(
        string $orderReference,
        ?string $providerReference = null,
        array $sanitizedMetadata = [],
    ): array {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $providerReference, $sanitizedMetadata): array {
            $order = VtuOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('VTU order not found.', 'order_not_found', 404);
            }

            if ($order->status === VtuOrder::STATUS_SUCCESSFUL) {
                return [
                    'updated' => false,
                    'already_finalized' => true,
                    'order' => $order,
                ];
            }

            if (in_array($order->status, [VtuOrder::STATUS_REVERSED, VtuOrder::STATUS_FAILED], true)) {
                throw new WalletSettlementException(
                    'Cannot mark an already reversed or failed order as successful.',
                    'order_already_reversed',
                    409,
                );
            }

            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            $order->status = VtuOrder::STATUS_SUCCESSFUL;
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata, [
                'reconciliation_required' => false,
            ]);
            $order->completed_at = CarbonImmutable::now();
            $order->save();

            return [
                'updated' => true,
                'already_finalized' => false,
                'order' => $order->fresh(),
            ];
        }, 3);
    }

    /**
     * Atomically issue a compensating credit for a confirmed-failed VTU order with a unique
     * reversal reference (`REV-{order_reference}`). Idempotent on duplicate calls/callbacks.
     *
     * @param  array<string, mixed>  $sanitizedMetadata
     * @return array{
     *     refunded: bool,
     *     already_refunded: bool,
     *     order: VtuOrder,
     *     wallet: Wallet,
     *     reversal_transaction: WalletTransaction
     * }
     */
    public function refundFailedVtuOrder(
        string $orderReference,
        string $failureReason,
        ?string $providerReference = null,
        array $sanitizedMetadata = [],
    ): array {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $failureReason, $providerReference, $sanitizedMetadata): array {
            // 1. Lock order first, then wallet (deterministic ordering).
            $order = VtuOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('VTU order not found.', 'order_not_found', 404);
            }

            $wallet = Wallet::query()
                ->where('user_id', $order->user_id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null) {
                throw new WalletSettlementException('Associated wallet not found.', 'wallet_not_found', 404);
            }

            $reversalReference = 'REV-' . $order->reference;
            $existingReversal = WalletTransaction::query()
                ->where('reference', $reversalReference)
                ->first();

            // 2. Idempotent duplicate-refund guard.
            if ($existingReversal !== null || $order->status === VtuOrder::STATUS_REVERSED) {
                if (
                    $existingReversal === null
                    || $existingReversal->user_id !== $order->user_id
                    || $existingReversal->wallet_id !== $wallet->id
                ) {
                    throw new WalletSettlementException(
                        'Inconsistent reversal state detected for VTU order.',
                        'inconsistent_reversal_state',
                        409,
                    );
                }

                return [
                    'refunded' => false,
                    'already_refunded' => true,
                    'order' => $order,
                    'wallet' => $wallet,
                    'reversal_transaction' => $existingReversal,
                ];
            }

            if ($order->status === VtuOrder::STATUS_SUCCESSFUL) {
                throw new WalletSettlementException(
                    'Cannot refund a VTU order that has already succeeded.',
                    'order_already_successful',
                    409,
                );
            }

            // 3. Verify original debit exists before issuing compensating credit.
            $originalDebit = WalletTransaction::query()
                ->where('reference', $order->reference)
                ->where('user_id', $order->user_id)
                ->where('direction', WalletTransaction::DIRECTION_DEBIT)
                ->first();

            if ($originalDebit === null) {
                throw new WalletSettlementException(
                    'Cannot refund VTU order without an existing debit ledger entry.',
                    'missing_original_debit',
                    409,
                );
            }

            $refundAmountKobo = (int) $order->total_charged_kobo;
            if ($refundAmountKobo <= 0 || $refundAmountKobo !== (int) $originalDebit->amount_kobo) {
                throw new WalletSettlementException(
                    'Reversal amount does not match original debit amount.',
                    'reversal_amount_mismatch',
                    409,
                );
            }

            // 4. Credit wallet atomically without touching locked_balance_kobo.
            $balanceBeforeKobo = (int) $wallet->available_balance_kobo;
            $balanceAfterKobo = $balanceBeforeKobo + $refundAmountKobo;

            $wallet->available_balance_kobo = $balanceAfterKobo;
            $wallet->ledger_balance_kobo = (int) $wallet->ledger_balance_kobo + $refundAmountKobo;
            $wallet->save();

            // 5. Create single immutable compensating credit ledger record.
            $reversalTransaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $order->user_id,
                'reference' => $reversalReference,
                'idempotency_key' => $order->idempotency_key,
                'direction' => WalletTransaction::DIRECTION_CREDIT,
                'source' => WalletTransaction::SOURCE_ORDER_REVERSAL,
                'amount_kobo' => $refundAmountKobo,
                'balance_before_kobo' => $balanceBeforeKobo,
                'balance_after_kobo' => $balanceAfterKobo,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => sprintf('Automatic reversal for failed %s order (%s)', $order->service, $order->reference),
                'related_order_id' => $order->id,
            ]);

            // 6. Finalize order as Reversed with sanitized failure details.
            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            $order->status = VtuOrder::STATUS_REVERSED;
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata, [
                'failure_reason' => mb_substr(trim($failureReason), 0, 200),
                'refunded' => true,
                'reversal_reference' => $reversalReference,
                'reconciliation_required' => false,
            ]);
            $order->completed_at = CarbonImmutable::now();
            $order->save();

            return [
                'refunded' => true,
                'already_refunded' => false,
                'order' => $order->fresh(),
                'wallet' => $wallet->fresh(),
                'reversal_transaction' => $reversalTransaction,
            ];
        }, 3);
    }

    /**
     * Keep a Pending VTU order pending and flag it for manual/async reconciliation
     * when upstream delivery status is uncertain (e.g. timeout or ambiguous response).
     * Never refunds automatically.
     *
     * @param  array<string, mixed>  $sanitizedMetadata
     */
    public function markVtuOrderUncertain(
        string $orderReference,
        string $reason,
        ?string $providerReference = null,
        array $sanitizedMetadata = [],
    ): VtuOrder {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $reason, $providerReference, $sanitizedMetadata): VtuOrder {
            $order = VtuOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('VTU order not found.', 'order_not_found', 404);
            }

            // Never overwrite an already terminal order (e.g. finalized by a concurrent callback).
            if ($order->status !== VtuOrder::STATUS_PENDING) {
                return $order;
            }

            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata, [
                'reconciliation_required' => true,
                'uncertain_reason' => mb_substr(trim($reason), 0, 200),
            ]);
            $order->save();

            return $order->fresh();
        }, 3);
    }

    /**
     * Atomically validate eligibility and balance, debit the user's wallet, create an immutable
     * debit WalletTransaction, and create a Pending ElectricityOrder linked via debit_transaction_id.
     *
     * Never allows negative balances and never modifies locked_balance_kobo.
     *
     * @param  array{
     *     reference: string,
     *     idempotency_key: ?string,
     *     electricity_provider_id: string,
     *     disco_code: string,
     *     meter_number: string,
     *     meter_type: string,
     *     customer_name?: ?string,
     *     customer_address?: ?string,
     *     customer_phone?: ?string,
     *     amount_kobo: int,
     *     fee_kobo: int,
     *     total_charged_kobo: int,
     *     provider_name?: ?string,
     *     description: string,
     *     metadata?: array<string, mixed>
     * }  $orderData
     * @return array{order: ElectricityOrder, wallet: Wallet, transaction: WalletTransaction}
     */
    public function debitForElectricityOrder(User $user, array $orderData): array
    {
        $reference = trim((string) ($orderData['reference'] ?? ''));
        $meterType = strtolower(trim((string) ($orderData['meter_type'] ?? '')));
        $amountKobo = (int) ($orderData['amount_kobo'] ?? 0);
        $feeKobo = (int) ($orderData['fee_kobo'] ?? 0);
        $totalChargedKobo = (int) ($orderData['total_charged_kobo'] ?? 0);

        if ($reference === '') {
            throw new WalletSettlementException('Electricity order reference is required.', 'invalid_reference', 422);
        }

        if (! in_array($meterType, ['prepaid', 'postpaid'], true)) {
            throw new WalletSettlementException('Unsupported electricity meter type.', 'invalid_meter_type', 422);
        }

        if ($amountKobo <= 0 || $feeKobo < 0 || $totalChargedKobo <= 0 || $totalChargedKobo !== ($amountKobo + $feeKobo)) {
            throw new WalletSettlementException('Invalid electricity order monetary amounts.', 'invalid_order_amounts', 422);
        }

        return DB::transaction(function () use ($user, $orderData, $reference, $meterType, $amountKobo, $feeKobo, $totalChargedKobo): array {
            // 1. Lock user and validate eligibility.
            $lockedUser = User::query()
                ->where('id', $user->id)
                ->lockForUpdate()
                ->first();

            if ($lockedUser === null) {
                throw new WalletSettlementException('User account not found.', 'user_not_found', 404);
            }

            if (! in_array(strtolower(trim((string) $lockedUser->status)), self::ELIGIBLE_USER_STATUSES, true)) {
                throw new WalletSettlementException(
                    'Your account is not eligible to pay electricity bills.',
                    'user_not_eligible',
                    403,
                );
            }

            // 2. Lock wallet and validate active NGN status.
            $wallet = Wallet::query()
                ->where('user_id', $lockedUser->id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null) {
                throw new WalletSettlementException('Wallet not found.', 'wallet_not_found', 404);
            }

            if (strtolower(trim((string) $wallet->status)) !== 'active') {
                throw new WalletSettlementException(
                    'Wallet is not active and cannot be debited.',
                    'wallet_not_active',
                    403,
                );
            }

            if (strtoupper(trim((string) $wallet->currency)) !== self::REQUIRED_CURRENCY) {
                throw new WalletSettlementException('Wallet currency must be NGN.', 'currency_mismatch', 422);
            }

            // 3. Guard against duplicate reference debit.
            if (
                ElectricityOrder::query()->where('reference', $reference)->exists()
                || WalletTransaction::query()->where('reference', $reference)->exists()
            ) {
                throw new WalletSettlementException(
                    'Electricity order reference has already been debited.',
                    'duplicate_order_reference',
                    409,
                );
            }

            // 4. Enforce non-negative balance invariant under row lock.
            $balanceBeforeKobo = (int) $wallet->available_balance_kobo;
            $ledgerBeforeKobo = (int) $wallet->ledger_balance_kobo;

            if ($balanceBeforeKobo < $totalChargedKobo || $ledgerBeforeKobo < $totalChargedKobo) {
                throw new WalletSettlementException(
                    'Insufficient wallet balance.',
                    'insufficient_balance',
                    422,
                );
            }

            $balanceAfterKobo = $balanceBeforeKobo - $totalChargedKobo;
            $ledgerAfterKobo = $ledgerBeforeKobo - $totalChargedKobo;

            $wallet->available_balance_kobo = $balanceAfterKobo;
            $wallet->ledger_balance_kobo = $ledgerAfterKobo;
            $wallet->save();

            // 5. Create immutable debit ledger entry (related_order_id stays null for non-VTU tables).
            $transaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $lockedUser->id,
                'reference' => $reference,
                'idempotency_key' => $orderData['idempotency_key'] ?? null,
                'direction' => WalletTransaction::DIRECTION_DEBIT,
                'source' => WalletTransaction::SOURCE_VTU_BILL,
                'amount_kobo' => $totalChargedKobo,
                'balance_before_kobo' => $balanceBeforeKobo,
                'balance_after_kobo' => $balanceAfterKobo,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => (string) $orderData['description'],
                'related_order_id' => null,
            ]);

            // 6. Create Pending ElectricityOrder linked cleanly to debit_transaction_id.
            $order = ElectricityOrder::create([
                'reference' => $reference,
                'idempotency_key' => $orderData['idempotency_key'] ?? null,
                'user_id' => $lockedUser->id,
                'electricity_provider_id' => (string) $orderData['electricity_provider_id'],
                'disco_code' => strtoupper(trim((string) $orderData['disco_code'])),
                'meter_number' => trim((string) $orderData['meter_number']),
                'meter_type' => $meterType,
                'customer_name' => $orderData['customer_name'] ?? null,
                'customer_address' => $orderData['customer_address'] ?? null,
                'customer_phone' => $orderData['customer_phone'] ?? null,
                'amount_kobo' => $amountKobo,
                'fee_kobo' => $feeKobo,
                'total_charged_kobo' => $totalChargedKobo,
                'status' => ElectricityOrder::STATUS_PENDING,
                'provider_name' => $orderData['provider_name'] ?? null,
                'provider_reference' => null,
                'token' => null,
                'units' => null,
                'debit_transaction_id' => $transaction->id,
                'reversal_transaction_id' => null,
                'reconciliation_required' => false,
                'metadata' => is_array($orderData['metadata'] ?? null) ? $orderData['metadata'] : [],
                'completed_at' => null,
            ]);

            return [
                'order' => $order->fresh(),
                'wallet' => $wallet->fresh(),
                'transaction' => $transaction,
            ];
        }, 3);
    }

    /**
     * Atomically mark a Pending ElectricityOrder as Successful (idempotent on duplicate calls).
     *
     * @param  array<string, mixed>  $sanitizedMetadata
     * @return array{updated: bool, already_finalized: bool, order: ElectricityOrder}
     */
    public function finalizeElectricityOrderSuccess(
        string $orderReference,
        ?string $providerReference = null,
        ?string $token = null,
        ?string $units = null,
        array $sanitizedMetadata = [],
    ): array {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $providerReference, $token, $units, $sanitizedMetadata): array {
            $order = ElectricityOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('Electricity order not found.', 'order_not_found', 404);
            }

            if ($order->status === ElectricityOrder::STATUS_SUCCESSFUL) {
                return [
                    'updated' => false,
                    'already_finalized' => true,
                    'order' => $order,
                ];
            }

            if (in_array($order->status, [ElectricityOrder::STATUS_REVERSED, ElectricityOrder::STATUS_FAILED], true)) {
                throw new WalletSettlementException(
                    'Cannot mark an already reversed or failed electricity order as successful.',
                    'order_already_reversed',
                    409,
                );
            }

            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            $order->status = ElectricityOrder::STATUS_SUCCESSFUL;
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            if ($order->meter_type === 'prepaid' && $token !== null && trim($token) !== '') {
                $order->encrypted_token = trim($token);
                $order->token = null;
            }
            if ($units !== null && trim($units) !== '') {
                $order->units = trim($units);
            }
            $order->reconciliation_required = false;
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata);
            $order->completed_at = CarbonImmutable::now();
            $order->save();

            return [
                'updated' => true,
                'already_finalized' => false,
                'order' => $order->fresh(),
            ];
        }, 3);
    }

    /**
     * Atomically issue a compensating wallet credit for a confirmed-failed ElectricityOrder
     * using a unique reversal reference (`REV-{order_reference}`). Idempotent on retries.
     *
     * @param  array<string, mixed>  $sanitizedMetadata
     * @return array{
     *     refunded: bool,
     *     already_refunded: bool,
     *     order: ElectricityOrder,
     *     wallet: Wallet,
     *     reversal_transaction: WalletTransaction
     * }
     */
    public function refundFailedElectricityOrder(
        string $orderReference,
        string $failureReason,
        ?string $providerReference = null,
        array $sanitizedMetadata = [],
    ): array {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $failureReason, $providerReference, $sanitizedMetadata): array {
            $order = ElectricityOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('Electricity order not found.', 'order_not_found', 404);
            }

            $wallet = Wallet::query()
                ->where('user_id', $order->user_id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null) {
                throw new WalletSettlementException('Associated wallet not found.', 'wallet_not_found', 404);
            }

            $reversalReference = 'REV-' . $order->reference;
            $existingReversal = WalletTransaction::query()
                ->where('reference', $reversalReference)
                ->first();

            if (
                $existingReversal !== null
                || $order->reversal_transaction_id !== null
                || $order->status === ElectricityOrder::STATUS_REVERSED
            ) {
                if (
                    $existingReversal === null
                    || $existingReversal->user_id !== $order->user_id
                    || $existingReversal->wallet_id !== $wallet->id
                ) {
                    throw new WalletSettlementException(
                        'Inconsistent reversal state detected for electricity order.',
                        'inconsistent_reversal_state',
                        409,
                    );
                }

                return [
                    'refunded' => false,
                    'already_refunded' => true,
                    'order' => $order,
                    'wallet' => $wallet,
                    'reversal_transaction' => $existingReversal,
                ];
            }

            if ($order->status === ElectricityOrder::STATUS_SUCCESSFUL) {
                throw new WalletSettlementException(
                    'Cannot refund an electricity order that has already succeeded.',
                    'order_already_successful',
                    409,
                );
            }

            $originalDebit = $order->debit_transaction_id !== null
                ? WalletTransaction::query()->where('id', $order->debit_transaction_id)->first()
                : WalletTransaction::query()
                    ->where('reference', $order->reference)
                    ->where('user_id', $order->user_id)
                    ->where('direction', WalletTransaction::DIRECTION_DEBIT)
                    ->first();

            if ($originalDebit === null || $originalDebit->user_id !== $order->user_id) {
                throw new WalletSettlementException(
                    'Cannot refund electricity order without an existing debit ledger entry.',
                    'missing_original_debit',
                    409,
                );
            }

            $refundAmountKobo = (int) $order->total_charged_kobo;
            if ($refundAmountKobo <= 0 || $refundAmountKobo !== (int) $originalDebit->amount_kobo) {
                throw new WalletSettlementException(
                    'Reversal amount does not match original electricity debit amount.',
                    'reversal_amount_mismatch',
                    409,
                );
            }

            $balanceBeforeKobo = (int) $wallet->available_balance_kobo;
            $balanceAfterKobo = $balanceBeforeKobo + $refundAmountKobo;

            $wallet->available_balance_kobo = $balanceAfterKobo;
            $wallet->ledger_balance_kobo = (int) $wallet->ledger_balance_kobo + $refundAmountKobo;
            $wallet->save();

            $reversalTransaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $order->user_id,
                'reference' => $reversalReference,
                'idempotency_key' => $order->idempotency_key,
                'direction' => WalletTransaction::DIRECTION_CREDIT,
                'source' => WalletTransaction::SOURCE_ORDER_REVERSAL,
                'amount_kobo' => $refundAmountKobo,
                'balance_before_kobo' => $balanceBeforeKobo,
                'balance_after_kobo' => $balanceAfterKobo,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => sprintf('Automatic reversal for failed %s electricity order (%s)', $order->disco_code, $order->reference),
                'related_order_id' => null,
            ]);

            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            $order->status = ElectricityOrder::STATUS_REVERSED;
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            $order->reversal_transaction_id = $reversalTransaction->id;
            $order->reconciliation_required = false;
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata, [
                'failure_reason' => mb_substr(trim($failureReason), 0, 200),
                'refunded' => true,
                'reversal_reference' => $reversalReference,
            ]);
            $order->completed_at = CarbonImmutable::now();
            $order->save();

            return [
                'refunded' => true,
                'already_refunded' => false,
                'order' => $order->fresh(),
                'wallet' => $wallet->fresh(),
                'reversal_transaction' => $reversalTransaction,
            ];
        }, 3);
    }

    /**
     * Keep a Pending ElectricityOrder pending and flag reconciliation_required = true
     * when upstream outcome is uncertain. Never refunds automatically.
     *
     * @param  array<string, mixed>  $sanitizedMetadata
     */
    public function markElectricityOrderUncertain(
        string $orderReference,
        string $reason,
        ?string $providerReference = null,
        array $sanitizedMetadata = [],
    ): ElectricityOrder {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $reason, $providerReference, $sanitizedMetadata): ElectricityOrder {
            $order = ElectricityOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('Electricity order not found.', 'order_not_found', 404);
            }

            if ($order->status !== ElectricityOrder::STATUS_PENDING) {
                return $order;
            }

            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            $order->reconciliation_required = true;
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata, [
                'uncertain_reason' => mb_substr(trim($reason), 0, 200),
            ]);
            $order->save();

            return $order->fresh();
        }, 3);
    }

    /**
     * Atomically validate eligibility and balance, debit the user's wallet, create an immutable
     * debit WalletTransaction, and create a Pending CableTvOrder linked via debit_transaction_id.
     *
     * Never allows negative balances and never modifies locked_balance_kobo.
     *
     * @param  array{
     *     reference: string,
     *     idempotency_key: ?string,
     *     cable_tv_provider_id: string,
     *     cable_tv_package_id: string,
     *     provider_code: string,
     *     package_code: string,
     *     package_name: string,
     *     subscription_type: string,
     *     duration_months: int,
     *     smartcard_number: string,
     *     customer_name?: ?string,
     *     customer_status?: ?string,
     *     current_bouquet?: ?string,
     *     customer_phone?: ?string,
     *     amount_kobo: int,
     *     fee_kobo: int,
     *     total_charged_kobo: int,
     *     provider_name?: ?string,
     *     description: string,
     *     metadata?: array<string, mixed>
     * }  $orderData
     * @return array{order: CableTvOrder, wallet: Wallet, transaction: WalletTransaction}
     */
    public function debitForCableTvOrder(User $user, array $orderData): array
    {
        $reference = trim((string) ($orderData['reference'] ?? ''));
        $subscriptionType = strtolower(trim((string) ($orderData['subscription_type'] ?? '')));
        $durationMonths = (int) ($orderData['duration_months'] ?? 0);
        $amountKobo = (int) ($orderData['amount_kobo'] ?? 0);
        $feeKobo = (int) ($orderData['fee_kobo'] ?? 0);
        $totalChargedKobo = (int) ($orderData['total_charged_kobo'] ?? 0);

        if ($reference === '') {
            throw new WalletSettlementException('Cable TV order reference is required.', 'invalid_reference', 422);
        }

        if (! in_array($subscriptionType, ['renew', 'change'], true)) {
            throw new WalletSettlementException('Unsupported Cable TV subscription type.', 'invalid_subscription_type', 422);
        }

        if ($durationMonths < 1 || $durationMonths > 12) {
            throw new WalletSettlementException('Invalid Cable TV subscription duration.', 'invalid_duration', 422);
        }

        if ($amountKobo <= 0 || $feeKobo < 0 || $totalChargedKobo <= 0 || $totalChargedKobo !== ($amountKobo + $feeKobo)) {
            throw new WalletSettlementException('Invalid Cable TV order monetary amounts.', 'invalid_order_amounts', 422);
        }

        return DB::transaction(function () use ($user, $orderData, $reference, $subscriptionType, $durationMonths, $amountKobo, $feeKobo, $totalChargedKobo): array {
            // 1. Lock user and validate eligibility.
            $lockedUser = User::query()
                ->where('id', $user->id)
                ->lockForUpdate()
                ->first();

            if ($lockedUser === null) {
                throw new WalletSettlementException('User account not found.', 'user_not_found', 404);
            }

            if (! in_array(strtolower(trim((string) $lockedUser->status)), self::ELIGIBLE_USER_STATUSES, true)) {
                throw new WalletSettlementException(
                    'Your account is not eligible to pay Cable TV subscriptions.',
                    'user_not_eligible',
                    403,
                );
            }

            // 2. Lock wallet and validate active NGN status.
            $wallet = Wallet::query()
                ->where('user_id', $lockedUser->id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null) {
                throw new WalletSettlementException('Wallet not found.', 'wallet_not_found', 404);
            }

            if (strtolower(trim((string) $wallet->status)) !== 'active') {
                throw new WalletSettlementException(
                    'Wallet is not active and cannot be debited.',
                    'wallet_not_active',
                    403,
                );
            }

            if (strtoupper(trim((string) $wallet->currency)) !== self::REQUIRED_CURRENCY) {
                throw new WalletSettlementException('Wallet currency must be NGN.', 'currency_mismatch', 422);
            }

            // 3. Guard against duplicate debit reference.
            if (
                CableTvOrder::query()->where('reference', $reference)->exists()
                || WalletTransaction::query()->where('reference', $reference)->exists()
            ) {
                throw new WalletSettlementException(
                    'Cable TV order reference has already been debited.',
                    'duplicate_order_reference',
                    409,
                );
            }

            // 4. Enforce non-negative balance invariant under row lock.
            $balanceBeforeKobo = (int) $wallet->available_balance_kobo;
            $ledgerBeforeKobo = (int) $wallet->ledger_balance_kobo;

            if ($balanceBeforeKobo < $totalChargedKobo || $ledgerBeforeKobo < $totalChargedKobo) {
                throw new WalletSettlementException(
                    'Insufficient wallet balance.',
                    'insufficient_balance',
                    422,
                );
            }

            $balanceAfterKobo = $balanceBeforeKobo - $totalChargedKobo;
            $ledgerAfterKobo = $ledgerBeforeKobo - $totalChargedKobo;

            $wallet->available_balance_kobo = $balanceAfterKobo;
            $wallet->ledger_balance_kobo = $ledgerAfterKobo;
            $wallet->save();

            // 5. Create immutable debit ledger entry (related_order_id stays null for non-VTU tables).
            $transaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $lockedUser->id,
                'reference' => $reference,
                'idempotency_key' => $orderData['idempotency_key'] ?? null,
                'direction' => WalletTransaction::DIRECTION_DEBIT,
                'source' => WalletTransaction::SOURCE_VTU_BILL,
                'amount_kobo' => $totalChargedKobo,
                'balance_before_kobo' => $balanceBeforeKobo,
                'balance_after_kobo' => $balanceAfterKobo,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => (string) $orderData['description'],
                'related_order_id' => null,
            ]);

            // 6. Create Pending CableTvOrder linked cleanly to debit_transaction_id.
            $order = CableTvOrder::create([
                'reference' => $reference,
                'idempotency_key' => $orderData['idempotency_key'] ?? null,
                'user_id' => $lockedUser->id,
                'cable_tv_provider_id' => (string) $orderData['cable_tv_provider_id'],
                'cable_tv_package_id' => (string) $orderData['cable_tv_package_id'],
                'provider_code' => strtoupper(trim((string) $orderData['provider_code'])),
                'package_code' => trim((string) $orderData['package_code']),
                'package_name' => trim((string) $orderData['package_name']),
                'subscription_type' => $subscriptionType,
                'duration_months' => $durationMonths,
                'smartcard_number' => trim((string) $orderData['smartcard_number']),
                'customer_name' => $orderData['customer_name'] ?? null,
                'customer_status' => $orderData['customer_status'] ?? null,
                'current_bouquet' => $orderData['current_bouquet'] ?? null,
                'customer_phone' => $orderData['customer_phone'] ?? null,
                'amount_kobo' => $amountKobo,
                'fee_kobo' => $feeKobo,
                'total_charged_kobo' => $totalChargedKobo,
                'status' => CableTvOrder::STATUS_PENDING,
                'provider_name' => $orderData['provider_name'] ?? null,
                'provider_reference' => null,
                'debit_transaction_id' => $transaction->id,
                'reversal_transaction_id' => null,
                'reconciliation_required' => false,
                'metadata' => is_array($orderData['metadata'] ?? null) ? $orderData['metadata'] : [],
                'completed_at' => null,
            ]);

            return [
                'order' => $order->fresh(),
                'wallet' => $wallet->fresh(),
                'transaction' => $transaction,
            ];
        }, 3);
    }

    /**
     * Atomically mark a Pending CableTvOrder as Successful (idempotent on duplicate calls).
     *
     * @param  array<string, mixed>  $sanitizedMetadata
     * @return array{updated: bool, already_finalized: bool, order: CableTvOrder}
     */
    public function finalizeCableTvOrderSuccess(
        string $orderReference,
        ?string $providerReference = null,
        array $sanitizedMetadata = [],
    ): array {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $providerReference, $sanitizedMetadata): array {
            $order = CableTvOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('Cable TV order not found.', 'order_not_found', 404);
            }

            if ($order->status === CableTvOrder::STATUS_SUCCESSFUL) {
                return [
                    'updated' => false,
                    'already_finalized' => true,
                    'order' => $order,
                ];
            }

            if (in_array($order->status, [CableTvOrder::STATUS_REVERSED, CableTvOrder::STATUS_FAILED], true)) {
                throw new WalletSettlementException(
                    'Cannot mark an already reversed or failed Cable TV order as successful.',
                    'order_already_reversed',
                    409,
                );
            }

            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            $order->status = CableTvOrder::STATUS_SUCCESSFUL;
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            $order->reconciliation_required = false;
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata);
            $order->completed_at = CarbonImmutable::now();
            $order->save();

            return [
                'updated' => true,
                'already_finalized' => false,
                'order' => $order->fresh(),
            ];
        }, 3);
    }

    /**
     * Atomically issue a compensating wallet credit for a confirmed-failed CableTvOrder
     * using a unique reversal reference (`REV-{order_reference}`). Idempotent on retries.
     *
     * @param  array<string, mixed>  $sanitizedMetadata
     * @return array{
     *     refunded: bool,
     *     already_refunded: bool,
     *     order: CableTvOrder,
     *     wallet: Wallet,
     *     reversal_transaction: WalletTransaction
     * }
     */
    public function refundFailedCableTvOrder(
        string $orderReference,
        string $failureReason,
        ?string $providerReference = null,
        array $sanitizedMetadata = [],
    ): array {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $failureReason, $providerReference, $sanitizedMetadata): array {
            $order = CableTvOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('Cable TV order not found.', 'order_not_found', 404);
            }

            $wallet = Wallet::query()
                ->where('user_id', $order->user_id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null) {
                throw new WalletSettlementException('Associated wallet not found.', 'wallet_not_found', 404);
            }

            $reversalReference = 'REV-' . $order->reference;
            $existingReversal = WalletTransaction::query()
                ->where('reference', $reversalReference)
                ->first();

            if (
                $existingReversal !== null
                || $order->reversal_transaction_id !== null
                || $order->status === CableTvOrder::STATUS_REVERSED
            ) {
                if (
                    $existingReversal === null
                    || $existingReversal->user_id !== $order->user_id
                    || $existingReversal->wallet_id !== $wallet->id
                ) {
                    throw new WalletSettlementException(
                        'Inconsistent reversal state detected for Cable TV order.',
                        'inconsistent_reversal_state',
                        409,
                    );
                }

                return [
                    'refunded' => false,
                    'already_refunded' => true,
                    'order' => $order,
                    'wallet' => $wallet,
                    'reversal_transaction' => $existingReversal,
                ];
            }

            if ($order->status === CableTvOrder::STATUS_SUCCESSFUL) {
                throw new WalletSettlementException(
                    'Cannot refund a Cable TV order that has already succeeded.',
                    'order_already_successful',
                    409,
                );
            }

            $originalDebit = $order->debit_transaction_id !== null
                ? WalletTransaction::query()->where('id', $order->debit_transaction_id)->first()
                : WalletTransaction::query()
                    ->where('reference', $order->reference)
                    ->where('user_id', $order->user_id)
                    ->where('direction', WalletTransaction::DIRECTION_DEBIT)
                    ->first();

            if ($originalDebit === null || $originalDebit->user_id !== $order->user_id) {
                throw new WalletSettlementException(
                    'Cannot refund Cable TV order without an existing debit ledger entry.',
                    'missing_original_debit',
                    409,
                );
            }

            $refundAmountKobo = (int) $order->total_charged_kobo;
            if ($refundAmountKobo <= 0 || $refundAmountKobo !== (int) $originalDebit->amount_kobo) {
                throw new WalletSettlementException(
                    'Reversal amount does not match original Cable TV debit amount.',
                    'reversal_amount_mismatch',
                    409,
                );
            }

            $balanceBeforeKobo = (int) $wallet->available_balance_kobo;
            $balanceAfterKobo = $balanceBeforeKobo + $refundAmountKobo;

            $wallet->available_balance_kobo = $balanceAfterKobo;
            $wallet->ledger_balance_kobo = (int) $wallet->ledger_balance_kobo + $refundAmountKobo;
            $wallet->save();

            $reversalTransaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $order->user_id,
                'reference' => $reversalReference,
                'idempotency_key' => $order->idempotency_key,
                'direction' => WalletTransaction::DIRECTION_CREDIT,
                'source' => WalletTransaction::SOURCE_ORDER_REVERSAL,
                'amount_kobo' => $refundAmountKobo,
                'balance_before_kobo' => $balanceBeforeKobo,
                'balance_after_kobo' => $balanceAfterKobo,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => sprintf('Automatic reversal for failed %s Cable TV order (%s)', $order->provider_code, $order->reference),
                'related_order_id' => null,
            ]);

            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            $order->status = CableTvOrder::STATUS_REVERSED;
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            $order->reversal_transaction_id = $reversalTransaction->id;
            $order->reconciliation_required = false;
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata, [
                'failure_reason' => mb_substr(trim($failureReason), 0, 200),
                'refunded' => true,
                'reversal_reference' => $reversalReference,
            ]);
            $order->completed_at = CarbonImmutable::now();
            $order->save();

            return [
                'refunded' => true,
                'already_refunded' => false,
                'order' => $order->fresh(),
                'wallet' => $wallet->fresh(),
                'reversal_transaction' => $reversalTransaction,
            ];
        }, 3);
    }

    /**
     * Keep a Pending CableTvOrder pending and flag reconciliation_required = true
     * when upstream outcome is uncertain. Never refunds automatically.
     *
     * @param  array<string, mixed>  $sanitizedMetadata
     */
    public function markCableTvOrderUncertain(
        string $orderReference,
        string $reason,
        ?string $providerReference = null,
        array $sanitizedMetadata = [],
    ): CableTvOrder {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $reason, $providerReference, $sanitizedMetadata): CableTvOrder {
            $order = CableTvOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('Cable TV order not found.', 'order_not_found', 404);
            }

            if ($order->status !== CableTvOrder::STATUS_PENDING) {
                return $order;
            }

            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            $order->reconciliation_required = true;
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata, [
                'uncertain_reason' => mb_substr(trim($reason), 0, 200),
            ]);
            $order->save();

            return $order->fresh();
        }, 3);
    }

    /**
     * Atomically validate eligibility and balance, debit the user's wallet, create an immutable
     * debit WalletTransaction, and create a Pending EducationPinOrder linked via debit_transaction_id.
     *
     * Never allows negative balances and never modifies locked_balance_kobo.
     *
     * @param  array{
     *     reference: string,
     *     idempotency_key: ?string,
     *     education_pin_provider_id: string,
     *     education_pin_product_id: string,
     *     provider_code: string,
     *     product_code: string,
     *     product_name: string,
     *     exam_type?: ?string,
     *     exam_session?: ?string,
     *     quantity: int,
     *     profile_code?: ?string,
     *     customer_phone?: ?string,
     *     unit_price_kobo: int,
     *     amount_kobo: int,
     *     fee_kobo: int,
     *     total_charged_kobo: int,
     *     provider_name?: ?string,
     *     description: string,
     *     metadata?: array<string, mixed>
     * }  $orderData
     * @return array{order: EducationPinOrder, wallet: Wallet, transaction: WalletTransaction}
     */
    public function debitForEducationPinOrder(User $user, array $orderData): array
    {
        $reference = trim((string) ($orderData['reference'] ?? ''));
        $quantity = (int) ($orderData['quantity'] ?? 0);
        $unitPriceKobo = (int) ($orderData['unit_price_kobo'] ?? 0);
        $amountKobo = (int) ($orderData['amount_kobo'] ?? 0);
        $feeKobo = (int) ($orderData['fee_kobo'] ?? 0);
        $totalChargedKobo = (int) ($orderData['total_charged_kobo'] ?? 0);

        if ($reference === '') {
            throw new WalletSettlementException('Education PIN order reference is required.', 'invalid_reference', 422);
        }

        if ($quantity < 1 || $unitPriceKobo <= 0 || $amountKobo !== ($unitPriceKobo * $quantity) || $feeKobo < 0 || $totalChargedKobo !== ($amountKobo + $feeKobo)) {
            throw new WalletSettlementException('Invalid Education PIN order monetary amounts.', 'invalid_order_amounts', 422);
        }

        return DB::transaction(function () use ($user, $orderData, $reference, $quantity, $unitPriceKobo, $amountKobo, $feeKobo, $totalChargedKobo): array {
            // 1. Lock user and validate eligibility.
            $lockedUser = User::query()
                ->where('id', $user->id)
                ->lockForUpdate()
                ->first();

            if ($lockedUser === null) {
                throw new WalletSettlementException('User account not found.', 'user_not_found', 404);
            }

            if (! in_array(strtolower(trim((string) $lockedUser->status)), self::ELIGIBLE_USER_STATUSES, true)) {
                throw new WalletSettlementException(
                    'Your account is not eligible to purchase Education PINs.',
                    'user_not_eligible',
                    403,
                );
            }

            // 2. Lock wallet and validate active NGN status.
            $wallet = Wallet::query()
                ->where('user_id', $lockedUser->id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null) {
                throw new WalletSettlementException('Wallet not found.', 'wallet_not_found', 404);
            }

            if (strtolower(trim((string) $wallet->status)) !== 'active') {
                throw new WalletSettlementException(
                    'Wallet is not active and cannot be debited.',
                    'wallet_not_active',
                    403,
                );
            }

            if (strtoupper(trim((string) $wallet->currency)) !== self::REQUIRED_CURRENCY) {
                throw new WalletSettlementException('Wallet currency must be NGN.', 'currency_mismatch', 422);
            }

            // 3. Guard against duplicate reference debit.
            if (
                EducationPinOrder::query()->where('reference', $reference)->exists()
                || WalletTransaction::query()->where('reference', $reference)->exists()
            ) {
                throw new WalletSettlementException(
                    'Education PIN order reference has already been debited.',
                    'duplicate_order_reference',
                    409,
                );
            }

            // 4. Enforce non-negative balance invariant under row lock.
            $balanceBeforeKobo = (int) $wallet->available_balance_kobo;
            $ledgerBeforeKobo = (int) $wallet->ledger_balance_kobo;

            if ($balanceBeforeKobo < $totalChargedKobo || $ledgerBeforeKobo < $totalChargedKobo) {
                throw new WalletSettlementException(
                    'Insufficient wallet balance.',
                    'insufficient_balance',
                    422,
                );
            }

            $balanceAfterKobo = $balanceBeforeKobo - $totalChargedKobo;
            $ledgerAfterKobo = $ledgerBeforeKobo - $totalChargedKobo;

            $wallet->available_balance_kobo = $balanceAfterKobo;
            $wallet->ledger_balance_kobo = $ledgerAfterKobo;
            $wallet->save();

            // 5. Create immutable debit ledger entry (never contains PIN values).
            $transaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $lockedUser->id,
                'reference' => $reference,
                'idempotency_key' => $orderData['idempotency_key'] ?? null,
                'direction' => WalletTransaction::DIRECTION_DEBIT,
                'source' => WalletTransaction::SOURCE_VTU_BILL,
                'amount_kobo' => $totalChargedKobo,
                'balance_before_kobo' => $balanceBeforeKobo,
                'balance_after_kobo' => $balanceAfterKobo,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => (string) $orderData['description'],
                'related_order_id' => null,
            ]);

            // 6. Create Pending EducationPinOrder linked cleanly to debit_transaction_id.
            $order = EducationPinOrder::create([
                'reference' => $reference,
                'idempotency_key' => $orderData['idempotency_key'] ?? null,
                'user_id' => $lockedUser->id,
                'education_pin_provider_id' => (string) $orderData['education_pin_provider_id'],
                'education_pin_product_id' => (string) $orderData['education_pin_product_id'],
                'provider_code' => strtoupper(trim((string) $orderData['provider_code'])),
                'product_code' => trim((string) $orderData['product_code']),
                'product_name' => trim((string) $orderData['product_name']),
                'exam_type' => $orderData['exam_type'] ?? null,
                'exam_session' => $orderData['exam_session'] ?? null,
                'quantity' => $quantity,
                'profile_code' => $orderData['profile_code'] ?? null,
                'customer_phone' => $orderData['customer_phone'] ?? null,
                'unit_price_kobo' => $unitPriceKobo,
                'amount_kobo' => $amountKobo,
                'fee_kobo' => $feeKobo,
                'total_charged_kobo' => $totalChargedKobo,
                'status' => EducationPinOrder::STATUS_PENDING,
                'provider_name' => $orderData['provider_name'] ?? null,
                'provider_reference' => null,
                'delivered_pins' => null,
                'pin_count' => 0,
                'debit_transaction_id' => $transaction->id,
                'reversal_transaction_id' => null,
                'reconciliation_required' => false,
                'metadata' => is_array($orderData['metadata'] ?? null) ? $orderData['metadata'] : [],
                'completed_at' => null,
            ]);

            return [
                'order' => $order->fresh(),
                'wallet' => $wallet->fresh(),
                'transaction' => $transaction,
            ];
        }, 3);
    }

    /**
     * Atomically mark a Pending EducationPinOrder as Successful and persist encrypted PINs
     * (idempotent on duplicate calls).
     *
     * @param  list<array{pin: string, serial_number: ?string}>  $deliveredPins
     * @param  array<string, mixed>  $sanitizedMetadata
     * @return array{updated: bool, already_finalized: bool, order: EducationPinOrder}
     */
    public function finalizeEducationPinOrderSuccess(
        string $orderReference,
        array $deliveredPins,
        ?string $providerReference = null,
        array $sanitizedMetadata = [],
    ): array {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $deliveredPins, $providerReference, $sanitizedMetadata): array {
            $order = EducationPinOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('Education PIN order not found.', 'order_not_found', 404);
            }

            if ($order->status === EducationPinOrder::STATUS_SUCCESSFUL) {
                return [
                    'updated' => false,
                    'already_finalized' => true,
                    'order' => $order,
                ];
            }

            if (in_array($order->status, [EducationPinOrder::STATUS_REVERSED, EducationPinOrder::STATUS_FAILED], true)) {
                throw new WalletSettlementException(
                    'Cannot mark an already reversed or failed Education PIN order as successful.',
                    'order_already_reversed',
                    409,
                );
            }

            if (count($deliveredPins) < (int) $order->quantity) {
                throw new WalletSettlementException(
                    'Delivered PIN count is less than the ordered quantity.',
                    'incomplete_pin_delivery',
                    422,
                );
            }

            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            $order->status = EducationPinOrder::STATUS_SUCCESSFUL;
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            $order->delivered_pins = $deliveredPins;
            $order->pin_count = count($deliveredPins);
            $order->reconciliation_required = false;
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata);
            $order->completed_at = CarbonImmutable::now();
            $order->save();

            return [
                'updated' => true,
                'already_finalized' => false,
                'order' => $order->fresh(),
            ];
        }, 3);
    }

    /**
     * Atomically issue a compensating wallet credit for a confirmed-failed EducationPinOrder
     * using a unique reversal reference (`REV-{order_reference}`). Idempotent on retries.
     *
     * @param  array<string, mixed>  $sanitizedMetadata
     * @return array{
     *     refunded: bool,
     *     already_refunded: bool,
     *     order: EducationPinOrder,
     *     wallet: Wallet,
     *     reversal_transaction: WalletTransaction
     * }
     */
    public function refundFailedEducationPinOrder(
        string $orderReference,
        string $failureReason,
        ?string $providerReference = null,
        array $sanitizedMetadata = [],
    ): array {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $failureReason, $providerReference, $sanitizedMetadata): array {
            $order = EducationPinOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('Education PIN order not found.', 'order_not_found', 404);
            }

            $wallet = Wallet::query()
                ->where('user_id', $order->user_id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null) {
                throw new WalletSettlementException('Associated wallet not found.', 'wallet_not_found', 404);
            }

            $reversalReference = 'REV-' . $order->reference;
            $existingReversal = WalletTransaction::query()
                ->where('reference', $reversalReference)
                ->first();

            if (
                $existingReversal !== null
                || $order->reversal_transaction_id !== null
                || $order->status === EducationPinOrder::STATUS_REVERSED
            ) {
                if (
                    $existingReversal === null
                    || $existingReversal->user_id !== $order->user_id
                    || $existingReversal->wallet_id !== $wallet->id
                ) {
                    throw new WalletSettlementException(
                        'Inconsistent reversal state detected for Education PIN order.',
                        'inconsistent_reversal_state',
                        409,
                    );
                }

                return [
                    'refunded' => false,
                    'already_refunded' => true,
                    'order' => $order,
                    'wallet' => $wallet,
                    'reversal_transaction' => $existingReversal,
                ];
            }

            if ($order->status === EducationPinOrder::STATUS_SUCCESSFUL) {
                throw new WalletSettlementException(
                    'Cannot refund an Education PIN order that has already succeeded.',
                    'order_already_successful',
                    409,
                );
            }

            $originalDebit = $order->debit_transaction_id !== null
                ? WalletTransaction::query()->where('id', $order->debit_transaction_id)->first()
                : WalletTransaction::query()
                    ->where('reference', $order->reference)
                    ->where('user_id', $order->user_id)
                    ->where('direction', WalletTransaction::DIRECTION_DEBIT)
                    ->first();

            if ($originalDebit === null || $originalDebit->user_id !== $order->user_id) {
                throw new WalletSettlementException(
                    'Cannot refund Education PIN order without an existing debit ledger entry.',
                    'missing_original_debit',
                    409,
                );
            }

            $refundAmountKobo = (int) $order->total_charged_kobo;
            if ($refundAmountKobo <= 0 || $refundAmountKobo !== (int) $originalDebit->amount_kobo) {
                throw new WalletSettlementException(
                    'Reversal amount does not match original Education PIN debit amount.',
                    'reversal_amount_mismatch',
                    409,
                );
            }

            $balanceBeforeKobo = (int) $wallet->available_balance_kobo;
            $balanceAfterKobo = $balanceBeforeKobo + $refundAmountKobo;

            $wallet->available_balance_kobo = $balanceAfterKobo;
            $wallet->ledger_balance_kobo = (int) $wallet->ledger_balance_kobo + $refundAmountKobo;
            $wallet->save();

            $reversalTransaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $order->user_id,
                'reference' => $reversalReference,
                'idempotency_key' => $order->idempotency_key,
                'direction' => WalletTransaction::DIRECTION_CREDIT,
                'source' => WalletTransaction::SOURCE_ORDER_REVERSAL,
                'amount_kobo' => $refundAmountKobo,
                'balance_before_kobo' => $balanceBeforeKobo,
                'balance_after_kobo' => $balanceAfterKobo,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => sprintf('Automatic reversal for failed %s Education PIN order (%s)', $order->provider_code, $order->reference),
                'related_order_id' => null,
            ]);

            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            $order->status = EducationPinOrder::STATUS_REVERSED;
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            $order->delivered_pins = null;
            $order->pin_count = 0;
            $order->reversal_transaction_id = $reversalTransaction->id;
            $order->reconciliation_required = false;
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata, [
                'failure_reason' => mb_substr(trim($failureReason), 0, 200),
                'refunded' => true,
                'reversal_reference' => $reversalReference,
            ]);
            $order->completed_at = CarbonImmutable::now();
            $order->save();

            return [
                'refunded' => true,
                'already_refunded' => false,
                'order' => $order->fresh(),
                'wallet' => $wallet->fresh(),
                'reversal_transaction' => $reversalTransaction,
            ];
        }, 3);
    }

    /**
     * Keep a Pending EducationPinOrder pending and flag reconciliation_required = true
     * when upstream outcome is uncertain. Never refunds automatically and never exposes PINs.
     *
     * @param  array<string, mixed>  $sanitizedMetadata
     */
    public function markEducationPinOrderUncertain(
        string $orderReference,
        string $reason,
        ?string $providerReference = null,
        array $sanitizedMetadata = [],
    ): EducationPinOrder {
        $orderReference = trim($orderReference);

        return DB::transaction(function () use ($orderReference, $reason, $providerReference, $sanitizedMetadata): EducationPinOrder {
            $order = EducationPinOrder::query()
                ->where('reference', $orderReference)
                ->lockForUpdate()
                ->first();

            if ($order === null) {
                throw new WalletSettlementException('Education PIN order not found.', 'order_not_found', 404);
            }

            if ($order->status !== EducationPinOrder::STATUS_PENDING) {
                return $order;
            }

            $existingMeta = is_array($order->metadata) ? $order->metadata : [];
            if ($providerReference !== null && trim($providerReference) !== '') {
                $order->provider_reference = trim($providerReference);
            }
            $order->reconciliation_required = true;
            $order->metadata = array_merge($existingMeta, $sanitizedMetadata, [
                'uncertain_reason' => mb_substr(trim($reason), 0, 200),
            ]);
            $order->save();

            return $order->fresh();
        }, 3);
    }

    /**
     * Atomically apply an audited manual wallet credit or debit by a Super Admin.
     *
     * @return array{
     *     user: User,
     *     wallet: Wallet,
     *     transaction: WalletTransaction
     * }
     */
    public function applyManualAdminAdjustment(
        User $actor,
        string $targetUserId,
        string $direction,
        int $amountKobo,
        string $reason,
        ?string $idempotencyKey = null,
        ?string $ipAddress = null,
        ?string $userAgent = null,
    ): array {
        $cleanDirection = strtolower(trim($direction));
        if (! in_array($cleanDirection, [WalletTransaction::DIRECTION_CREDIT, WalletTransaction::DIRECTION_DEBIT], true)) {
            throw new WalletSettlementException('Direction must be credit or debit.', 'invalid_direction', 422);
        }

        if ($amountKobo < 100 || $amountKobo > 500_000_000) {
            throw new WalletSettlementException(
                'Adjustment amount must be between ₦1.00 and ₦5,000,000.00.',
                'invalid_amount',
                422,
            );
        }

        $cleanReason = trim($reason);
        if (mb_strlen($cleanReason) < 8) {
            throw new WalletSettlementException(
                'Mandatory audit reason must be at least 8 characters.',
                'invalid_reason',
                422,
            );
        }

        if ((string) $actor->id === $targetUserId) {
            throw new WalletSettlementException(
                'You cannot manually adjust your own wallet balance.',
                'self_adjustment_forbidden',
                422,
            );
        }

        return DB::transaction(function () use (
            $actor,
            $targetUserId,
            $cleanDirection,
            $amountKobo,
            $cleanReason,
            $idempotencyKey,
            $ipAddress,
            $userAgent
        ): array {
            $targetUser = User::query()
                ->whereKey($targetUserId)
                ->lockForUpdate()
                ->first();

            if ($targetUser === null) {
                throw new WalletSettlementException('Target user account not found.', 'user_not_found', 404);
            }

            if (! in_array($targetUser->role, ['customer', 'reseller'], true)) {
                throw new WalletSettlementException(
                    'Manual wallet adjustments are restricted to customer and reseller accounts.',
                    'ineligible_target_role',
                    422,
                );
            }

            $wallet = Wallet::query()
                ->where('user_id', $targetUser->id)
                ->lockForUpdate()
                ->first();

            if ($wallet === null) {
                throw new WalletSettlementException('Target user wallet not found.', 'wallet_not_found', 404);
            }

            if (strtoupper((string) $wallet->currency) !== self::REQUIRED_CURRENCY) {
                throw new WalletSettlementException('Unsupported wallet currency.', 'invalid_currency', 422);
            }

            $availableBefore = (int) $wallet->available_balance_kobo;
            $ledgerBefore = (int) $wallet->ledger_balance_kobo;

            if ($cleanDirection === WalletTransaction::DIRECTION_DEBIT) {
                if ($availableBefore < $amountKobo || $ledgerBefore < $amountKobo) {
                    throw new WalletSettlementException(
                        'Insufficient available wallet balance for manual debit.',
                        'insufficient_balance',
                        422,
                    );
                }

                $availableAfter = $availableBefore - $amountKobo;
                $ledgerAfter = $ledgerBefore - $amountKobo;
            } else {
                $availableAfter = $availableBefore + $amountKobo;
                $ledgerAfter = $ledgerBefore + $amountKobo;
            }

            $wallet->available_balance_kobo = $availableAfter;
            $wallet->ledger_balance_kobo = $ledgerAfter;
            $wallet->save();

            $reference = 'ADJ-' . strtoupper(Str::random(10));
            $transaction = WalletTransaction::create([
                'wallet_id' => $wallet->id,
                'user_id' => $targetUser->id,
                'reference' => $reference,
                'idempotency_key' => $idempotencyKey,
                'direction' => $cleanDirection,
                'source' => WalletTransaction::SOURCE_ADMIN_ADJUSTMENT,
                'amount_kobo' => $amountKobo,
                'balance_before_kobo' => $availableBefore,
                'balance_after_kobo' => $availableAfter,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => sprintf(
                    'Super Admin manual %s (%s): %s',
                    $cleanDirection,
                    $reference,
                    mb_substr($cleanReason, 0, 160)
                ),
                'related_order_id' => null,
            ]);

            AuditLog::create([
                'actor_id' => $actor->id,
                'action' => 'admin.wallet.adjusted',
                'entity_type' => 'wallet',
                'entity_id' => $wallet->id,
                'old_values' => [
                    'available_balance_kobo' => $availableBefore,
                    'ledger_balance_kobo' => $ledgerBefore,
                ],
                'new_values' => [
                    'available_balance_kobo' => $availableAfter,
                    'ledger_balance_kobo' => $ledgerAfter,
                    'direction' => $cleanDirection,
                    'amount_kobo' => $amountKobo,
                    'reference' => $reference,
                    'target_user_id' => $targetUser->id,
                    'reason' => $cleanReason,
                ],
                'ip_address' => $ipAddress,
                'user_agent' => $userAgent !== null ? mb_substr($userAgent, 0, 255) : null,
            ]);

            return [
                'user' => $targetUser->fresh(),
                'wallet' => $wallet->fresh(),
                'transaction' => $transaction,
            ];
        }, 3);
    }

    /**
     * Credit the referrer's wallet once (idempotently via COM-{order.reference})
     * when a referred user completes a VTU order.
     */
    public function creditReferralCommissionForVtuOrder(VtuOrder $order, float $commissionPercent): void
    {
        if ($commissionPercent <= 0 || $order->total_charged_kobo <= 0) {
            return;
        }

        $commissionKobo = (int) floor(($order->total_charged_kobo * $commissionPercent) / 100);
        if ($commissionKobo <= 0) {
            return;
        }

        $buyer = User::query()->find($order->user_id);
        if ($buyer === null || empty($buyer->referred_by) || (string) $buyer->referred_by === (string) $buyer->id) {
            return;
        }

        $commissionRef = 'COM-' . $order->reference;

        DB::transaction(function () use ($buyer, $order, $commissionKobo, $commissionRef, $commissionPercent): void {
            if (WalletTransaction::query()->where('reference', $commissionRef)->exists()) {
                return;
            }

            $referrerWallet = Wallet::query()
                ->where('user_id', $buyer->referred_by)
                ->lockForUpdate()
                ->first();

            if ($referrerWallet === null) {
                return;
            }

            $before = (int) $referrerWallet->available_balance_kobo;
            $ledgerBefore = (int) $referrerWallet->ledger_balance_kobo;
            $after = $before + $commissionKobo;
            $ledgerAfter = $ledgerBefore + $commissionKobo;

            $referrerWallet->available_balance_kobo = $after;
            $referrerWallet->ledger_balance_kobo = $ledgerAfter;
            $referrerWallet->save();

            WalletTransaction::create([
                'wallet_id' => $referrerWallet->id,
                'user_id' => $referrerWallet->user_id,
                'reference' => $commissionRef,
                'direction' => WalletTransaction::DIRECTION_CREDIT,
                'source' => WalletTransaction::SOURCE_COMMISSION_PAYOUT,
                'amount_kobo' => $commissionKobo,
                'balance_before_kobo' => $before,
                'balance_after_kobo' => $after,
                'status' => WalletTransaction::STATUS_SUCCESSFUL,
                'description' => sprintf(
                    'Referral commission (%.2f%%) from %s (%s)',
                    $commissionPercent,
                    $buyer->full_name ?: 'referral',
                    $order->reference
                ),
                'related_order_id' => $order->id,
            ]);
        }, 3);
    }

    private function parseExactPositiveKobo(mixed $value): ?int
    {
        if (is_int($value)) {
            return $value > 0 ? $value : null;
        }

        if (is_string($value) && preg_match('/^[1-9]\d*$/', trim($value)) === 1) {
            return (int) trim($value);
        }

        return null;
    }

    private function parsePaidAt(mixed $value, CarbonImmutable $fallback): CarbonImmutable
    {
        if (! is_string($value) || trim($value) === '') {
            return $fallback;
        }

        try {
            return CarbonImmutable::parse($value);
        } catch (Throwable) {
            return $fallback;
        }
    }
}
