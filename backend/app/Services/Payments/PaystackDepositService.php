<?php

namespace App\Services\Payments;

use App\Contracts\Integrations\PaymentGatewayInterface;
use App\Exceptions\PaymentGatewayException;
use App\Exceptions\WalletSettlementException;
use App\Models\Deposit;
use App\Models\Payment;
use App\Models\User;
use App\Models\Wallet;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class PaystackDepositService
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
        private readonly PaymentGatewayInterface $paymentGateway,
    ) {}

    /**
     * Initialize a Paystack wallet funding transaction without crediting the wallet.
     *
     * Wallet credits occur exclusively through WalletLedgerService after server-side
     * payment verification.
     *
     * @return array{deposit: Deposit, payment: Payment}
     */
    public function initialize(User $user, int $amountKobo, string $idempotencyKey): array
    {
        if (! in_array(strtolower(trim((string) $user->status)), self::ELIGIBLE_USER_STATUSES, true)) {
            throw new WalletSettlementException(
                'Your account is not eligible to fund a wallet.',
                'user_not_eligible',
                403,
            );
        }

        $wallet = Wallet::query()->where('user_id', $user->id)->first();
        if ($wallet === null) {
            throw new WalletSettlementException(
                'Wallet not found.',
                'wallet_not_found',
                404,
            );
        }

        if (strtolower(trim((string) $wallet->status)) !== 'active') {
            throw new WalletSettlementException(
                'Wallet is not active and cannot accept deposits.',
                'wallet_not_active',
                403,
            );
        }

        if (strtoupper(trim((string) $wallet->currency)) !== self::REQUIRED_CURRENCY) {
            throw new WalletSettlementException(
                'Wallet currency must be NGN.',
                'currency_mismatch',
                422,
            );
        }

        $depositReference = $this->generateUniqueReference('SWP-DEP', 'deposits');
        $paymentReference = $this->generateUniqueReference('SWP-PAY', 'payments');

        // Call Paystack outside any DB transaction so locks are never held across network I/O
        // and gateway failures leave zero orphaned pending records in the database.
        $initialized = $this->paymentGateway->initializeTransaction(
            email: (string) $user->email,
            amountKobo: $amountKobo,
            reference: $paymentReference,
            metadata: [
                'deposit_reference' => $depositReference,
                'user_id' => $user->id,
                'wallet_id' => $wallet->id,
            ],
        );

        if ($initialized['reference'] !== $paymentReference) {
            throw new PaymentGatewayException('Paystack returned an unexpected payment reference.');
        }

        $feeKobo = 0;
        $netAmountKobo = $amountKobo - $feeKobo;

        return DB::transaction(function () use (
            $user,
            $wallet,
            $depositReference,
            $paymentReference,
            $idempotencyKey,
            $amountKobo,
            $feeKobo,
            $netAmountKobo,
            $initialized,
        ): array {
            $deposit = Deposit::create([
                'reference' => $depositReference,
                'idempotency_key' => $idempotencyKey,
                'user_id' => $user->id,
                'wallet_id' => $wallet->id,
                'amount_kobo' => $amountKobo,
                'fee_kobo' => $feeKobo,
                'net_amount_kobo' => $netAmountKobo,
                'channel' => Deposit::CHANNEL_PAYSTACK,
                'status' => Deposit::STATUS_PENDING,
                'gateway_reference' => $paymentReference,
            ]);

            $payment = Payment::create([
                'reference' => $paymentReference,
                'user_id' => $user->id,
                'deposit_id' => $deposit->id,
                'gateway' => Payment::GATEWAY_PAYSTACK,
                'access_code' => $initialized['access_code'],
                'authorization_url' => $initialized['authorization_url'],
                'amount_kobo' => $amountKobo,
                'currency' => self::REQUIRED_CURRENCY,
                'status' => Payment::STATUS_INITIALIZED,
                'gateway_payload' => PaystackService::sanitizeGatewayPayload($initialized['raw']),
            ]);

            return [
                'deposit' => $deposit,
                'payment' => $payment,
            ];
        });
    }

    private function generateUniqueReference(string $prefix, string $table): string
    {
        $dateStamp = now()->format('Ymd');

        do {
            $candidate = sprintf('%s-%s-%s', $prefix, $dateStamp, strtoupper(Str::random(10)));
        } while (DB::table($table)->where('reference', $candidate)->exists());

        return $candidate;
    }
}
