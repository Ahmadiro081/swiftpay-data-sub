<?php

namespace App\Http\Controllers\Api\V1;

use App\Exceptions\PaymentGatewayException;
use App\Exceptions\WalletSettlementException;
use App\Http\Controllers\Controller;
use App\Http\Middleware\EnforceIdempotencyKey;
use App\Http\Requests\InitializePaystackDepositRequest;
use App\Models\Deposit;
use App\Models\VirtualAccount;
use App\Services\Payments\MonnifyDepositService;
use App\Services\Payments\MonnifyService;
use App\Services\Payments\PaystackService;
use App\Services\Payments\PaystackVirtualAccountService;
use App\Services\WalletLedgerService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class WalletFundingController extends Controller
{
    public function __construct(
        private readonly MonnifyDepositService $monnifyDepositService,
        private readonly MonnifyService $monnifyService,
        private readonly PaystackVirtualAccountService $paystackVirtualAccountService,
        private readonly PaystackService $paystackService,
        private readonly WalletLedgerService $walletLedgerService,
    ) {}

    public function depositAccount(Request $request): JsonResponse
    {
        if ($this->resolveProvider($request) === VirtualAccount::PROVIDER_PAYSTACK) {
            return $this->paystackDepositAccount($request);
        }

        $status = $this->monnifyDepositService->getDepositAccountStatus($request->user());
        $account = $status['virtual_account'];

        return response()->json([
            'success' => true,
            'message' => $account !== null
                ? 'Bank account retrieved.'
                : ($status['configured']
                    ? 'No bank account assigned yet.'
                    : 'Bank account setup is currently unavailable.'),
            'data' => [
                'provider' => VirtualAccount::PROVIDER_MONNIFY,
                'configured' => $status['configured'],
                'environment' => $status['environment'],
                'missing_configuration' => $status['missing_configuration'],
                'assignment_status' => $account !== null ? $account->status : 'not_requested',
                'virtual_account' => $account !== null ? $this->serializeVirtualAccount($account) : null,
            ],
        ]);
    }

    public function assignDepositAccount(Request $request): JsonResponse
    {
        if ($this->resolveProvider($request) === VirtualAccount::PROVIDER_PAYSTACK) {
            return $this->assignPaystackDepositAccount($request);
        }

        try {
            $account = $this->monnifyDepositService->assignVirtualAccount($request->user());
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
                'data' => [
                    'configured' => $this->monnifyService->isConfigured(),
                    'environment' => $this->monnifyService->environment(),
                    'missing_configuration' => $this->monnifyService->missingConfigKeys(),
                ],
            ], $e->httpStatus);
        } catch (PaymentGatewayException $e) {
            $status = $e->httpStatus === null ? 503 : 502;

            return response()->json([
                'success' => false,
                'message' => 'Unable to set up a bank account right now. Please try again.',
            ], $status);
        }

        return response()->json([
            'success' => true,
            'message' => 'Bank account ready.',
            'data' => [
                'provider' => VirtualAccount::PROVIDER_MONNIFY,
                'configured' => $this->monnifyService->isConfigured(),
                'environment' => $this->monnifyService->environment(),
                'missing_configuration' => $this->monnifyService->missingConfigKeys(),
                'assignment_status' => $account->status,
                'virtual_account' => $this->serializeVirtualAccount($account),
            ],
        ], 200);
    }

    public function paystackDepositAccount(Request $request): JsonResponse
    {
        $status = $this->paystackVirtualAccountService->getDepositAccountStatus($request->user());
        $account = $status['virtual_account'];

        $message = match ($status['assignment_status']) {
            VirtualAccount::STATUS_ACTIVE => 'Bank account retrieved.',
            VirtualAccount::STATUS_PENDING => 'Bank account setup is in progress.',
            VirtualAccount::STATUS_FAILED, 'identification_failed' => $status['assignment_note'] ?: 'Bank account setup failed.',
            default => $status['configured']
                ? 'No bank account assigned yet.'
                : 'Bank account setup is currently unavailable.',
        };

        return response()->json([
            'success' => true,
            'message' => $message,
            'data' => [
                'provider' => VirtualAccount::PROVIDER_PAYSTACK,
                'configured' => $status['configured'],
                'environment' => $status['environment'],
                'preferred_bank' => $status['preferred_bank'],
                'requires_identity' => $status['requires_identity'],
                'assignment_status' => $status['assignment_status'],
                'assignment_note' => $status['assignment_note'],
                'virtual_account' => $account !== null ? $this->serializeVirtualAccount($account) : null,
            ],
        ]);
    }

    public function assignPaystackDepositAccount(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'bvn' => ['nullable', 'string', 'regex:/^\d{11}$/'],
            'bank_code' => ['nullable', 'string', 'max:24'],
            'account_number' => ['nullable', 'string', 'regex:/^\d{10}$/'],
        ]);

        try {
            $result = $this->paystackVirtualAccountService->requestDedicatedAccount($request->user(), $validated);
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
                'data' => [
                    'provider' => VirtualAccount::PROVIDER_PAYSTACK,
                    'configured' => $this->paystackService->isConfigured(),
                    'environment' => $this->paystackService->dvaEnvironment(),
                    'requires_identity' => $this->paystackService->requiresDvaIdentity(),
                ],
            ], $e->httpStatus);
        } catch (PaymentGatewayException $e) {
            $status = $e->httpStatus === null ? 503 : 502;

            return response()->json([
                'success' => false,
                'message' => 'Unable to set up a bank account right now. Please try again.',
            ], $status);
        }

        $account = $result['virtual_account'];

        return response()->json([
            'success' => true,
            'message' => $result['message'],
            'data' => [
                'provider' => VirtualAccount::PROVIDER_PAYSTACK,
                'configured' => $this->paystackService->isConfigured(),
                'environment' => $this->paystackService->dvaEnvironment(),
                'preferred_bank' => $this->paystackService->dvaPreferredBank(),
                'requires_identity' => $this->paystackService->requiresDvaIdentity(),
                'assignment_status' => $result['assignment_status'],
                'virtual_account' => $account !== null ? $this->serializeVirtualAccount($account) : null,
            ],
        ], $result['already_assigned'] ? 200 : 202);
    }

    private function resolveProvider(Request $request): string
    {
        $requested = strtolower(trim((string) ($request->input('provider') ?? $request->query('provider') ?? '')));
        if (in_array($requested, [VirtualAccount::PROVIDER_PAYSTACK, VirtualAccount::PROVIDER_MONNIFY], true)) {
            return $requested;
        }

        $configured = strtolower(trim((string) config('services.virtual_account_provider', VirtualAccount::PROVIDER_MONNIFY)));

        return $configured === VirtualAccount::PROVIDER_PAYSTACK
            ? VirtualAccount::PROVIDER_PAYSTACK
            : VirtualAccount::PROVIDER_MONNIFY;
    }

    public function initiateBankTransfer(InitializePaystackDepositRequest $request): JsonResponse
    {
        $idempotencyKey = (string) $request->attributes->get(
            EnforceIdempotencyKey::REQUEST_ATTRIBUTE,
            (string) $request->header(EnforceIdempotencyKey::HEADER_NAME, ''),
        );

        try {
            $result = $this->monnifyDepositService->initiateBankTransferDeposit(
                user: $request->user(),
                amountKobo: $request->amountKobo(),
                idempotencyKey: $idempotencyKey,
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
                'data' => [
                    'configured' => $this->monnifyService->isConfigured(),
                    'missing_configuration' => $this->monnifyService->missingConfigKeys(),
                ],
            ], $e->httpStatus);
        } catch (PaymentGatewayException $e) {
            $status = $e->httpStatus === null ? 503 : 502;

            return response()->json([
                'success' => false,
                'message' => 'Unable to prepare bank transfer deposit at this time. Please try again.',
            ], $status);
        }

        $deposit = $result['deposit'];
        $payment = $result['payment'];
        $account = $result['virtual_account'];

        return response()->json([
            'success' => true,
            'message' => 'Bank transfer deposit initialized. Transfer to your dedicated account to credit your wallet.',
            'data' => [
                'deposit_id' => $deposit->id,
                'deposit_reference' => $deposit->reference,
                'payment_reference' => $payment->reference,
                'gateway' => $payment->gateway,
                'channel' => $deposit->channel,
                'amount_kobo' => $deposit->amount_kobo,
                'fee_kobo' => $deposit->fee_kobo,
                'net_amount_kobo' => $deposit->net_amount_kobo,
                'currency' => $payment->currency,
                'status' => $deposit->status,
                'virtual_account' => $this->serializeVirtualAccount($account),
            ],
        ], 201);
    }

    public function deposits(Request $request): JsonResponse
    {
        $perPage = max(1, min(50, (int) $request->query('per_page', 15)));
        $status = strtolower(trim((string) $request->query('status', '')));
        $channel = strtolower(trim((string) $request->query('channel', '')));
        $search = trim((string) $request->query('search', ''));

        $query = Deposit::query()
            ->with('latestPayment')
            ->where('user_id', $request->user()->id);

        if ($status !== '' && $status !== 'all') {
            $query->where('status', $status);
        }

        if ($channel !== '' && $channel !== 'all') {
            $query->where('channel', $channel);
        }

        if ($search !== '') {
            $like = '%' . str_replace(['%', '_'], ['\\%', '\\_'], $search) . '%';
            $query->where(function ($sub) use ($like): void {
                $sub->where('reference', 'like', $like)
                    ->orWhere('gateway_reference', 'like', $like);
            });
        }

        $paginated = $query->orderByDesc('created_at')->paginate($perPage);

        $paginated->getCollection()->transform(fn (Deposit $deposit): array => $this->serializeDeposit($deposit));

        return response()->json([
            'success' => true,
            'data' => $paginated,
        ]);
    }

    public function showDeposit(Request $request, string $reference): JsonResponse
    {
        $deposit = $this->findAuthorizedDeposit($request, $reference);
        if ($deposit instanceof JsonResponse) {
            return $deposit;
        }

        return response()->json([
            'success' => true,
            'data' => $this->serializeDeposit($deposit, includeReceiptDetails: true),
        ]);
    }

    public function verifyDeposit(Request $request, string $reference): JsonResponse
    {
        $deposit = $this->findAuthorizedDeposit($request, $reference);
        if ($deposit instanceof JsonResponse) {
            return $deposit;
        }

        $deposit->loadMissing('latestPayment');
        $gateway = $deposit->latestPayment?->gateway;

        try {
            if ($deposit->channel === Deposit::CHANNEL_PAYSTACK || $gateway === 'paystack') {
                $paymentRef = trim((string) ($deposit->gateway_reference ?? $deposit->latestPayment?->reference ?? ''));
                $result = $this->walletLedgerService->verifyAndSettlePaystackDeposit(
                    reference: $paymentRef,
                    expectedUserId: (string) $request->user()->id,
                );
            } else {
                $txRef = trim((string) ($request->input('transaction_reference') ?: $deposit->gateway_reference ?? ''));
                if ($txRef === '' || str_starts_with($txRef, 'SWP-MON-') || str_starts_with($txRef, 'DMS-MON-')) {
                    return response()->json([
                        'success' => true,
                        'message' => 'Deposit is still awaiting verified Monnify bank transfer webhook.',
                        'data' => [
                            'settled' => false,
                            'already_settled' => $deposit->status === Deposit::STATUS_APPROVED,
                            'deposit' => $this->serializeDeposit($deposit, includeReceiptDetails: true),
                        ],
                    ]);
                }

                $result = $this->monnifyDepositService->verifyAndSettleTransaction(
                    transactionReference: $txRef,
                    expectedDepositReference: $deposit->reference,
                    expectedUserId: (string) $request->user()->id,
                );
            }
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
                'message' => 'Unable to verify deposit with payment provider right now. Please try again.',
            ], $status);
        }

        $updatedDeposit = $result['deposit']->loadMissing('latestPayment');
        $wallet = $result['wallet'];

        return response()->json([
            'success' => true,
            'message' => $result['settled']
                ? 'Deposit verified and wallet credited.'
                : ($result['already_settled']
                    ? 'Deposit already verified and settled.'
                    : 'Deposit status updated.'),
            'data' => [
                'settled' => $result['settled'],
                'already_settled' => $result['already_settled'],
                'deposit' => $this->serializeDeposit($updatedDeposit, includeReceiptDetails: true),
                'wallet' => [
                    'currency' => $wallet->currency,
                    'available_balance_kobo' => $wallet->available_balance_kobo,
                    'ledger_balance_kobo' => $wallet->ledger_balance_kobo,
                    'locked_balance_kobo' => $wallet->locked_balance_kobo,
                    'status' => $wallet->status,
                ],
            ],
        ]);
    }

    private function findAuthorizedDeposit(Request $request, string $reference): Deposit|JsonResponse
    {
        $cleanRef = trim($reference);
        if ($cleanRef === '') {
            return response()->json([
                'success' => false,
                'message' => 'Deposit reference is required.',
            ], 422);
        }

        $deposit = Deposit::query()
            ->with('latestPayment')
            ->where('reference', $cleanRef)
            ->orWhere('gateway_reference', $cleanRef)
            ->first();

        if ($deposit === null) {
            return response()->json([
                'success' => false,
                'message' => 'Deposit record not found.',
            ], 404);
        }

        if ($deposit->user_id !== $request->user()->id) {
            return response()->json([
                'success' => false,
                'message' => 'Deposit does not belong to the authenticated user.',
            ], 403);
        }

        return $deposit;
    }

    /**
     * @return array<string, mixed>
     */
    private function serializeVirtualAccount(VirtualAccount $account): array
    {
        return [
            'id' => $account->id,
            'provider' => $account->provider,
            'environment' => $account->environment,
            'account_reference' => $account->account_reference,
            'account_name' => $account->account_name,
            'account_number' => $account->account_number,
            'bank_name' => $account->bank_name,
            'bank_code' => $account->bank_code,
            'currency' => $account->currency,
            'status' => $account->status,
            'assigned_at' => $account->assigned_at?->toIso8601String(),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function serializeDeposit(Deposit $deposit, bool $includeReceiptDetails = false): array
    {
        $payment = $deposit->latestPayment;
        $data = [
            'id' => $deposit->id,
            'reference' => $deposit->reference,
            'gateway_reference' => $deposit->gateway_reference,
            'channel' => $deposit->channel,
            'gateway' => $payment?->gateway,
            'amount_kobo' => $deposit->amount_kobo,
            'fee_kobo' => $deposit->fee_kobo,
            'net_amount_kobo' => $deposit->net_amount_kobo,
            'status' => $deposit->status,
            'payment_status' => $payment?->status,
            'currency' => $payment?->currency ?? 'NGN',
            'note' => $deposit->note,
            'verified_at' => $deposit->verified_at?->toIso8601String(),
            'paid_at' => $payment?->paid_at?->toIso8601String(),
            'created_at' => $deposit->created_at?->toIso8601String(),
        ];

        if ($includeReceiptDetails && is_array($payment?->gateway_payload)) {
            $data['receipt'] = [
                'account_reference' => $payment->gateway_payload['accountReference']
                    ?? $payment->gateway_payload['account_reference']
                    ?? null,
                'bank_name' => $payment->gateway_payload['bank_name'] ?? null,
                'account_number' => $payment->gateway_payload['account_number'] ?? null,
                'payment_method' => $payment->gateway_payload['paymentMethod'] ?? $deposit->channel,
            ];
        }

        return $data;
    }
}
