<?php

namespace App\Services\Education;

use App\Contracts\Integrations\EducationPinProviderInterface;
use App\Exceptions\EducationPinProviderException;
use App\Exceptions\WalletSettlementException;
use App\Models\EducationPinOrder;
use App\Models\EducationPinProduct;
use App\Models\EducationPinProvider;
use App\Models\User;
use App\Models\Wallet;
use App\Services\WalletLedgerService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

class EducationPinService
{
    public function __construct(
        private readonly EducationPinProviderInterface $educationPinProvider,
        private readonly WalletLedgerService $walletLedgerService,
        private readonly EducationPinProviderResponseNormalizer $normalizer,
    ) {}

    /**
     * Purchase WAEC, NECO, or JAMB PINs using server-authoritative pricing.
     *
     * External provider calls run strictly OUTSIDE database transactions.
     * PINs are never logged and are stored encrypted at rest only on fulfilled orders.
     *
     * @return array{
     *     outcome: string,
     *     order: EducationPinOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function purchase(
        User $user,
        string $providerCode,
        ?string $productCode,
        ?string $productId,
        int $quantity,
        ?string $profileCode,
        ?string $customerPhone,
        string $idempotencyKey,
    ): array {
        $provider = $this->resolveActiveProvider($providerCode);
        $product = $this->resolveActiveProduct($provider, $productCode, $productId);

        if ($quantity < (int) $product->min_quantity || $quantity > (int) $product->max_quantity) {
            throw new WalletSettlementException(
                sprintf(
                    'Quantity for %s must be between %d and %d.',
                    $product->name,
                    (int) $product->min_quantity,
                    (int) $product->max_quantity,
                ),
                'invalid_quantity',
                422,
            );
        }

        $cleanProfileCode = $profileCode !== null && trim($profileCode) !== '' ? strtoupper(trim($profileCode)) : null;
        if ($product->requires_profile_code && $cleanProfileCode === null) {
            throw new WalletSettlementException(
                sprintf('A valid candidate profile code is required for %s.', $product->name),
                'profile_code_required',
                422,
            );
        }

        // Authoritative server-side kobo pricing; client-supplied prices are never accepted.
        $unitPriceKobo = (int) $product->price_kobo;
        if ($unitPriceKobo <= 0) {
            throw new WalletSettlementException('Selected Education PIN product pricing is invalid.', 'invalid_product_pricing', 422);
        }

        $amountKobo = $unitPriceKobo * $quantity;
        $feeKobo = $product->resolveServiceFeeKobo($provider);
        $totalChargedKobo = $amountKobo + $feeKobo;

        $reference = $this->generateUniqueOrderReference();
        $upstreamExamBody = (string) ($provider->provider_code ?: $provider->code);
        $upstreamProductCode = (string) ($product->provider_product_code ?: $product->code);

        // 1. Atomic wallet debit + Pending EducationPinOrder creation inside DB::transaction().
        $debited = $this->walletLedgerService->debitForEducationPinOrder($user, [
            'reference' => $reference,
            'idempotency_key' => $idempotencyKey,
            'education_pin_provider_id' => $provider->id,
            'education_pin_product_id' => $product->id,
            'provider_code' => $provider->code,
            'product_code' => $product->code,
            'product_name' => $product->name,
            'exam_type' => $product->exam_type,
            'exam_session' => $product->exam_session,
            'quantity' => $quantity,
            'profile_code' => $cleanProfileCode,
            'customer_phone' => $customerPhone,
            'unit_price_kobo' => $unitPriceKobo,
            'amount_kobo' => $amountKobo,
            'fee_kobo' => $feeKobo,
            'total_charged_kobo' => $totalChargedKobo,
            'provider_name' => $this->educationPinProvider->providerName(),
            'description' => sprintf('%s purchase x%d (%s)', $product->name, $quantity, $reference),
            'metadata' => $this->normalizer->sanitizeMetadata([
                'provider_display_name' => $provider->name,
            ]),
        ]);

        // 2. Dispatch PIN purchase OUTSIDE any database transaction.
        return $this->dispatchAndSettlePurchase(
            order: $debited['order'],
            wallet: $debited['wallet'],
            purchaseCall: fn () => $this->educationPinProvider->purchasePin(
                examBody: $upstreamExamBody,
                productCode: $upstreamProductCode,
                quantity: $quantity,
                reference: $reference,
                options: [
                    'profile_code' => $cleanProfileCode,
                    'customer_phone' => $customerPhone,
                    'exam_type' => $product->exam_type,
                    'exam_session' => $product->exam_session,
                    'unit_price_kobo' => $unitPriceKobo,
                ],
            ),
        );
    }

    /**
     * Apply a provider outcome idempotently (safe for synchronous purchase, callbacks, or reconciliation).
     *
     * @param  array<string, mixed>  $rawProviderResponse
     * @return array{
     *     outcome: string,
     *     order: EducationPinOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function applyProviderOutcome(string $orderReference, array $rawProviderResponse): array
    {
        $order = EducationPinOrder::query()->where('reference', trim($orderReference))->first();
        if ($order === null) {
            throw new WalletSettlementException('Education PIN order not found.', 'order_not_found', 404);
        }

        $normalized = $this->normalizer->normalizePurchaseResponse($rawProviderResponse, (int) $order->quantity);
        $sanitizedMeta = $this->normalizer->sanitizeMetadata([
            'provider' => $this->educationPinProvider->providerName(),
            'provider_status' => $normalized['provider_status'],
            'provider_message' => $normalized['message'],
        ]);

        if ($normalized['outcome'] === EducationPinProviderInterface::OUTCOME_SUCCESS) {
            $result = $this->walletLedgerService->finalizeEducationPinOrderSuccess(
                orderReference: $order->reference,
                deliveredPins: $normalized['pins'],
                providerReference: $normalized['provider_reference'],
                sanitizedMetadata: $sanitizedMeta,
            );

            $wallet = Wallet::query()->where('user_id', $result['order']->user_id)->firstOrFail();
            if ($result['updated'] ?? true) {
                $this->enqueueCustomerReceiptSafely($result['order'], 'Successful', $wallet);
            }

            return [
                'outcome' => EducationPinProviderInterface::OUTCOME_SUCCESS,
                'order' => $result['order'],
                'wallet' => $wallet,
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'Education PIN generated successfully.',
            ];
        }

        if ($normalized['outcome'] === EducationPinProviderInterface::OUTCOME_FAILED) {
            $refund = $this->walletLedgerService->refundFailedEducationPinOrder(
                orderReference: $order->reference,
                failureReason: $normalized['message'],
                providerReference: $normalized['provider_reference'],
                sanitizedMetadata: $sanitizedMeta,
            );

            if (! ($refund['already_refunded'] ?? false)) {
                $this->enqueueCustomerReceiptSafely($refund['order'], 'Refunded', $refund['wallet']);
            }

            return [
                'outcome' => EducationPinProviderInterface::OUTCOME_FAILED,
                'order' => $refund['order'],
                'wallet' => $refund['wallet'],
                'refunded' => true,
                'reversal_reference' => $refund['reversal_transaction']->reference,
                'message' => 'Education PIN provider could not fulfill the order. Your wallet has been refunded.',
            ];
        }

        // Pending / uncertain outcome — NEVER refund automatically and NEVER expose PINs!
        $pendingOrder = $this->walletLedgerService->markEducationPinOrderUncertain(
            orderReference: $order->reference,
            reason: $normalized['message'],
            providerReference: $normalized['provider_reference'],
            sanitizedMetadata: $sanitizedMeta,
        );

        $wallet = Wallet::query()->where('user_id', $pendingOrder->user_id)->firstOrFail();

        return [
            'outcome' => EducationPinProviderInterface::OUTCOME_PENDING,
            'order' => $pendingOrder,
            'wallet' => $wallet,
            'refunded' => false,
            'reversal_reference' => null,
            'message' => 'Education PIN purchase is pending provider confirmation.',
        ];
    }

    /**
     * Reconcile a pending Education PIN order by querying upstream provider status outside DB transactions.
     *
     * @return array{
     *     outcome: string,
     *     order: EducationPinOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function reconcileOrder(string $orderReference): array
    {
        $order = EducationPinOrder::query()->where('reference', trim($orderReference))->first();
        if ($order === null) {
            throw new WalletSettlementException('Education PIN order not found.', 'order_not_found', 404);
        }

        $wallet = Wallet::query()->where('user_id', $order->user_id)->firstOrFail();

        if ($order->status !== EducationPinOrder::STATUS_PENDING) {
            return [
                'outcome' => $order->status === EducationPinOrder::STATUS_SUCCESSFUL
                    ? EducationPinProviderInterface::OUTCOME_SUCCESS
                    : EducationPinProviderInterface::OUTCOME_FAILED,
                'order' => $order,
                'wallet' => $wallet,
                'refunded' => $order->status === EducationPinOrder::STATUS_REVERSED,
                'reversal_reference' => is_array($order->metadata) ? ($order->metadata['reversal_reference'] ?? null) : null,
                'message' => 'Education PIN order is already finalized.',
            ];
        }

        try {
            $raw = $this->educationPinProvider->queryTransactionStatus($order->reference);
        } catch (EducationPinProviderException $e) {
            if (! $e->isUncertain) {
                return $this->applyProviderOutcome($order->reference, [
                    'status' => EducationPinProviderInterface::OUTCOME_FAILED,
                    'provider_reference' => $e->providerReference,
                    'message' => 'Education PIN provider confirmed failure.',
                ]);
            }

            $updated = $this->walletLedgerService->markEducationPinOrderUncertain(
                orderReference: $order->reference,
                reason: 'Education PIN order remains pending provider confirmation.',
                providerReference: $e->providerReference,
            );

            return [
                'outcome' => EducationPinProviderInterface::OUTCOME_PENDING,
                'order' => $updated,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'Education PIN order remains pending provider confirmation.',
            ];
        }

        return $this->applyProviderOutcome($order->reference, $raw);
    }

    private function resolveActiveProvider(string $providerCode): EducationPinProvider
    {
        $code = strtoupper(trim($providerCode));

        if (! in_array($code, EducationPinProvider::SUPPORTED_CODES, true)) {
            throw new WalletSettlementException('Unsupported Education PIN provider.', 'unsupported_provider', 422);
        }

        $provider = EducationPinProvider::query()
            ->where('code', $code)
            ->where('active', true)
            ->first();

        if ($provider === null) {
            throw new WalletSettlementException(
                'Selected Education PIN provider is currently unavailable.',
                'provider_unavailable',
                422,
            );
        }

        return $provider;
    }

    private function resolveActiveProduct(
        EducationPinProvider $provider,
        ?string $productCode,
        ?string $productId,
    ): EducationPinProduct {
        $query = EducationPinProduct::query();

        if ($productCode !== null && trim($productCode) !== '') {
            $query->where('code', trim($productCode));
        } elseif ($productId !== null && trim($productId) !== '') {
            $query->where('id', trim($productId));
        } else {
            throw new WalletSettlementException('A valid Education PIN product is required.', 'product_required', 422);
        }

        $product = $query->first();
        if ($product === null || ! $product->active) {
            throw new WalletSettlementException(
                'Selected Education PIN product is unavailable or inactive.',
                'product_unavailable',
                422,
            );
        }

        if ($product->education_pin_provider_id !== $provider->id) {
            throw new WalletSettlementException(
                'Selected product does not belong to the specified examination body.',
                'product_provider_mismatch',
                422,
            );
        }

        return $product;
    }

    /**
     * @param  callable(): array<string, mixed>  $purchaseCall
     * @return array{
     *     outcome: string,
     *     order: EducationPinOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    private function dispatchAndSettlePurchase(EducationPinOrder $order, Wallet $wallet, callable $purchaseCall): array
    {
        try {
            $rawResponse = $purchaseCall();
        } catch (EducationPinProviderException $e) {
            // Never log provider response bodies or PINs.
            Log::warning('Education PIN provider exception during purchase.', [
                'reference' => $order->reference,
                'provider' => $this->educationPinProvider->providerName(),
                'uncertain' => $e->isUncertain,
                'http_status' => $e->httpStatus,
            ]);

            if (! $e->isUncertain) {
                $refund = $this->walletLedgerService->refundFailedEducationPinOrder(
                    orderReference: $order->reference,
                    failureReason: 'Education PIN provider rejected the purchase.',
                    providerReference: $e->providerReference,
                    sanitizedMetadata: [
                        'provider' => $this->educationPinProvider->providerName(),
                        'provider_status' => 'confirmed_failure',
                    ],
                );

                return [
                    'outcome' => EducationPinProviderInterface::OUTCOME_FAILED,
                    'order' => $refund['order'],
                    'wallet' => $refund['wallet'],
                    'refunded' => true,
                    'reversal_reference' => $refund['reversal_transaction']->reference,
                    'message' => 'Education PIN provider could not fulfill the order. Your wallet has been refunded.',
                ];
            }

            $pendingOrder = $this->walletLedgerService->markEducationPinOrderUncertain(
                orderReference: $order->reference,
                reason: 'Upstream provider timeout or ambiguous response.',
                providerReference: $e->providerReference,
                sanitizedMetadata: [
                    'provider' => $this->educationPinProvider->providerName(),
                    'provider_status' => 'uncertain_timeout_or_error',
                ],
            );

            return [
                'outcome' => EducationPinProviderInterface::OUTCOME_PENDING,
                'order' => $pendingOrder,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'Education PIN purchase submitted and is pending confirmation. Do not retry with a new reference until resolved.',
            ];
        } catch (Throwable $e) {
            Log::error('Unexpected error during Education PIN dispatch; marking pending reconciliation.', [
                'reference' => $order->reference,
                'provider' => $this->educationPinProvider->providerName(),
                'exception' => $e::class,
            ]);

            $pendingOrder = $this->walletLedgerService->markEducationPinOrderUncertain(
                orderReference: $order->reference,
                reason: 'Uncertain provider communication error.',
                sanitizedMetadata: [
                    'provider' => $this->educationPinProvider->providerName(),
                    'provider_status' => 'uncertain_exception',
                ],
            );

            return [
                'outcome' => EducationPinProviderInterface::OUTCOME_PENDING,
                'order' => $pendingOrder,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'Education PIN purchase is pending confirmation due to a temporary communication issue.',
            ];
        }

        return $this->applyProviderOutcome($order->reference, $rawResponse);
    }

    private function generateUniqueOrderReference(): string
    {
        $dateStamp = now()->format('Ymd');

        do {
            $candidate = sprintf('SWP-EDU-%s-%s', $dateStamp, strtoupper(Str::random(10)));
        } while (
            DB::table('education_pin_orders')->where('reference', $candidate)->exists()
            || DB::table('wallet_transactions')->where('reference', $candidate)->exists()
        );

        return $candidate;
    }

    private function enqueueCustomerReceiptSafely(EducationPinOrder $order, string $statusLabel, Wallet $wallet): void
    {
        try {
            $user = User::query()->find($order->user_id);
            if ($user === null || $user->email_verified_at === null || trim((string) $user->email) === '') {
                return;
            }
            $recipient = trim((string) ($order->recipient_phone ?? $user->phone ?? ''));
            app(\App\Services\Notifications\NotificationOutboxService::class)->enqueueTransactionNotification(
                user: $user,
                orderReference: (string) $order->reference,
                serviceLabel: strtoupper((string) $order->exam_body) . ' Exam PIN',
                totalChargedKobo: (int) $order->total_charged_kobo,
                status: $statusLabel,
                channel: \App\Models\NotificationOutbox::CHANNEL_EMAIL,
                recipient: $recipient !== '' ? $recipient : null,
                balanceAfterKobo: (int) $wallet->available_balance_kobo,
                planDetail: "{$order->quantity}x PIN",
            );
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('Failed to enqueue education PIN customer receipt email.', [
                'reference' => $order->reference,
                'error' => $e->getMessage(),
            ]);
        }
    }
}
