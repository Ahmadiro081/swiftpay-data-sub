<?php

namespace App\Http\Controllers\Api\V1;

use App\Exceptions\PaymentGatewayException;
use App\Exceptions\WalletSettlementException;
use App\Http\Controllers\Controller;
use App\Http\Middleware\EnforceIdempotencyKey;
use App\Http\Requests\InitializePaystackDepositRequest;
use App\Services\Payments\PaystackDepositService;
use App\Services\WalletLedgerService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class PaystackFundingController extends Controller
{
    public function __construct(
        private readonly PaystackDepositService $depositService,
        private readonly WalletLedgerService $walletLedgerService,
    ) {}

    public function initialize(InitializePaystackDepositRequest $request): JsonResponse
    {
        $idempotencyKey = (string) $request->attributes->get(
            EnforceIdempotencyKey::REQUEST_ATTRIBUTE,
            (string) $request->header(EnforceIdempotencyKey::HEADER_NAME, ''),
        );

        try {
            $result = $this->depositService->initialize(
                user: $request->user(),
                amountKobo: $request->amountKobo(),
                idempotencyKey: $idempotencyKey,
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        } catch (PaymentGatewayException $e) {
            $status = $e->httpStatus === null ? 503 : 502;

            return response()->json([
                'success' => false,
                'message' => 'Unable to initialize Paystack payment at this time. Please try again.',
            ], $status);
        }

        $deposit = $result['deposit'];
        $payment = $result['payment'];

        return response()->json([
            'success' => true,
            'message' => 'Paystack deposit initialized successfully.',
            'data' => [
                'deposit_id' => $deposit->id,
                'deposit_reference' => $deposit->reference,
                'payment_id' => $payment->id,
                'payment_reference' => $payment->reference,
                'gateway_reference' => $deposit->gateway_reference,
                'gateway' => $payment->gateway,
                'authorization_url' => $payment->authorization_url,
                'access_code' => $payment->access_code,
                'amount_kobo' => $deposit->amount_kobo,
                'fee_kobo' => $deposit->fee_kobo,
                'net_amount_kobo' => $deposit->net_amount_kobo,
                'currency' => $payment->currency,
                'status' => $deposit->status,
            ],
        ], 201);
    }

    public function verify(Request $request, string $reference): JsonResponse
    {
        $reference = trim($reference);
        if ($reference === '' || preg_match('/^[\x21-\x7E]{1,128}$/', $reference) !== 1) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid payment reference.',
                'reason' => 'invalid_reference',
            ], 422);
        }

        try {
            // Strictly scope verification to the authenticated Sanctum user; never trust client amount or user_id.
            $result = $this->walletLedgerService->verifyAndSettlePaystackDeposit(
                reference: $reference,
                expectedUserId: (string) $request->user()->id,
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        } catch (PaymentGatewayException $e) {
            $status = $e->httpStatus === null ? 503 : 502;

            return response()->json([
                'success' => false,
                'message' => 'Unable to verify Paystack payment at this time. Please try again.',
            ], $status);
        }

        $payment = $result['payment'];
        $deposit = $result['deposit'];
        $wallet = $result['wallet'];
        $transaction = $result['transaction'];

        return response()->json([
            'success' => true,
            'message' => $result['already_settled']
                ? 'Payment already verified and settled.'
                : 'Payment verified and wallet credited successfully.',
            'data' => [
                'settled' => $result['settled'],
                'already_settled' => $result['already_settled'],
                'payment_reference' => $payment->reference,
                'deposit_reference' => $deposit->reference,
                'transaction_reference' => $transaction->reference,
                'gateway' => $payment->gateway,
                'payment_status' => $payment->status,
                'deposit_status' => $deposit->status,
                'amount_kobo' => $deposit->amount_kobo,
                'fee_kobo' => $deposit->fee_kobo,
                'net_amount_kobo' => $deposit->net_amount_kobo,
                'currency' => $payment->currency,
                'channel' => $payment->channel,
                'paid_at' => $payment->paid_at?->toIso8601String(),
                'verified_at' => $deposit->verified_at?->toIso8601String(),
                'wallet' => [
                    'currency' => $wallet->currency,
                    'available_balance_kobo' => $wallet->available_balance_kobo,
                    'ledger_balance_kobo' => $wallet->ledger_balance_kobo,
                    'locked_balance_kobo' => $wallet->locked_balance_kobo,
                    'status' => $wallet->status,
                ],
            ],
        ], 200);
    }
}
