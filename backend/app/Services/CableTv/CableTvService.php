<?php

namespace App\Services\CableTv;

use App\Contracts\Integrations\CableTvProviderInterface;
use App\Exceptions\CableTvProviderException;
use App\Exceptions\WalletSettlementException;
use App\Models\CableTvOrder;
use App\Models\CableTvPackage;
use App\Models\CableTvProvider;
use App\Models\User;
use App\Models\Wallet;
use App\Services\WalletLedgerService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

class CableTvService
{
    /**
     * @var list<string>
     */
    private const ELIGIBLE_USER_STATUSES = [
        'active',
        'pending verification',
    ];

    public function __construct(
        private readonly CableTvProviderInterface $cableTvProvider,
        private readonly WalletLedgerService $walletLedgerService,
        private readonly CableTvProviderResponseNormalizer $normalizer,
    ) {}

    /**
     * Validate a DStv, GOtv, or StarTimes smartcard / IUC number externally.
     *
     * @return array{
     *     provider: CableTvProvider,
     *     smartcard_number: string,
     *     customer_name: string,
     *     customer_status: ?string,
     *     current_bouquet: ?string,
     *     due_date: ?string,
     *     message: string
     * }
     */
    public function validateSmartcard(string $providerCode, string $smartcardNumber): array
    {
        $provider = $this->resolveActiveProvider($providerCode);
        $upstreamProviderCode = (string) ($provider->provider_code ?: $provider->code);

        $raw = $this->cableTvProvider->verifySmartcard(
            providerCode: $upstreamProviderCode,
            smartcardNumber: $smartcardNumber,
        );

        $normalized = $this->normalizer->normalizeSmartcardVerification($raw);
        if (! $normalized['valid'] || $normalized['customer_name'] === null) {
            throw new WalletSettlementException(
                $normalized['message'],
                'invalid_smartcard',
                422,
            );
        }

        return [
            'provider' => $provider,
            'smartcard_number' => $smartcardNumber,
            'customer_name' => $normalized['customer_name'],
            'customer_status' => $normalized['customer_status'],
            'current_bouquet' => $normalized['current_bouquet'],
            'due_date' => $normalized['due_date'],
            'message' => $normalized['message'],
        ];
    }

    /**
     * Purchase a Cable TV subscription or renewal using server-authoritative package pricing.
     *
     * External provider calls (smartcard verification and vending) run strictly OUTSIDE DB transactions.
     *
     * @return array{
     *     outcome: string,
     *     order: CableTvOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function purchase(
        User $user,
        string $providerCode,
        ?string $packageCode,
        ?string $packageId,
        string $smartcardNumber,
        string $subscriptionType,
        ?int $requestedDurationMonths,
        ?string $customerPhone,
        string $idempotencyKey,
    ): array {
        $provider = $this->resolveActiveProvider($providerCode);

        if (! $provider->supportsSubscriptionType($subscriptionType)) {
            throw new WalletSettlementException(
                sprintf('%s does not currently support %s subscriptions.', $provider->short_name, $subscriptionType),
                'subscription_type_unsupported',
                422,
            );
        }

        $package = $this->resolveActivePackage($provider, $packageCode, $packageId);

        // Compute server-authoritative duration and kobo total (never trusting client prices).
        $packageDuration = max(1, (int) $package->duration_months);
        if ($requestedDurationMonths === null) {
            $durationMonths = $packageDuration;
            $multiplier = 1;
        } elseif ($packageDuration === 1) {
            $durationMonths = $requestedDurationMonths;
            $multiplier = $requestedDurationMonths;
        } elseif ($requestedDurationMonths === $packageDuration) {
            $durationMonths = $packageDuration;
            $multiplier = 1;
        } else {
            throw new WalletSettlementException(
                sprintf('Selected package requires a fixed duration of %d month(s).', $packageDuration),
                'invalid_duration',
                422,
            );
        }

        $basePriceKobo = (int) $package->price_kobo;
        if ($basePriceKobo <= 0) {
            throw new WalletSettlementException('Selected Cable TV package pricing is invalid.', 'invalid_package_pricing', 422);
        }

        $amountKobo = $basePriceKobo * $multiplier;
        $feeKobo = $package->resolveServiceFeeKobo($provider);
        $totalChargedKobo = $amountKobo + $feeKobo;

        // Pre-flight eligibility & balance check before invoking external smartcard verification.
        // Re-verified authoritatively under lockForUpdate() inside WalletLedgerService::debitForCableTvOrder().
        $this->assertPreFlightEligibility($user, $totalChargedKobo);

        // 1. Verify smartcard externally before debiting wallet (never trust client customer_name).
        $verified = $this->validateSmartcard($provider->code, $smartcardNumber);

        $reference = $this->generateUniqueOrderReference();
        $upstreamProviderCode = (string) ($provider->provider_code ?: $provider->code);
        $upstreamPackageCode = (string) ($package->provider_package_code ?: $package->code);

        // 2. Atomically debit wallet and create Pending CableTvOrder inside DB::transaction().
        $debited = $this->walletLedgerService->debitForCableTvOrder($user, [
            'reference' => $reference,
            'idempotency_key' => $idempotencyKey,
            'cable_tv_provider_id' => $provider->id,
            'cable_tv_package_id' => $package->id,
            'provider_code' => $provider->code,
            'package_code' => $package->code,
            'package_name' => $package->name,
            'subscription_type' => $subscriptionType,
            'duration_months' => $durationMonths,
            'smartcard_number' => $smartcardNumber,
            'customer_name' => $verified['customer_name'],
            'customer_status' => $verified['customer_status'],
            'current_bouquet' => $verified['current_bouquet'],
            'customer_phone' => $customerPhone,
            'amount_kobo' => $amountKobo,
            'fee_kobo' => $feeKobo,
            'total_charged_kobo' => $totalChargedKobo,
            'provider_name' => $this->cableTvProvider->providerName(),
            'description' => sprintf('%s %s subscription (%d mo) for %s (%s)', $provider->short_name, $package->name, $durationMonths, $smartcardNumber, $reference),
            'metadata' => $this->normalizer->sanitizeMetadata([
                'provider_display_name' => $provider->name,
                'validity_days' => (int) $package->validity_days * $multiplier,
                'due_date' => $verified['due_date'],
            ]),
        ]);

        // 3. Dispatch subscription vending OUTSIDE any database transaction.
        return $this->dispatchAndSettleVend(
            order: $debited['order'],
            wallet: $debited['wallet'],
            vendCall: fn () => $this->cableTvProvider->vendSubscription(
                providerCode: $upstreamProviderCode,
                smartcardNumber: $smartcardNumber,
                bouquetCode: $upstreamPackageCode,
                amountKobo: $amountKobo,
                reference: $reference,
                options: [
                    'subscription_type' => $subscriptionType,
                    'duration_months' => $durationMonths,
                    'customer_name' => $verified['customer_name'],
                    'customer_phone' => $customerPhone,
                ],
            ),
        );
    }

    /**
     * Apply a provider outcome idempotently (safe for synchronous vend, callbacks, or reconciliation).
     *
     * @param  array<string, mixed>  $rawProviderResponse
     * @return array{
     *     outcome: string,
     *     order: CableTvOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function applyProviderOutcome(string $orderReference, array $rawProviderResponse): array
    {
        $order = CableTvOrder::query()->where('reference', trim($orderReference))->first();
        if ($order === null) {
            throw new WalletSettlementException('Cable TV order not found.', 'order_not_found', 404);
        }

        $normalized = $this->normalizer->normalizeVendResponse($rawProviderResponse);
        $sanitizedMeta = $this->normalizer->sanitizeMetadata([
            'provider' => $this->cableTvProvider->providerName(),
            'provider_status' => $normalized['provider_status'],
            'provider_message' => $normalized['message'],
        ]);

        if ($normalized['outcome'] === CableTvProviderInterface::OUTCOME_SUCCESS) {
            $result = $this->walletLedgerService->finalizeCableTvOrderSuccess(
                orderReference: $order->reference,
                providerReference: $normalized['provider_reference'],
                sanitizedMetadata: $sanitizedMeta,
            );

            $wallet = Wallet::query()->where('user_id', $result['order']->user_id)->firstOrFail();
            if ($result['updated'] ?? true) {
                $this->enqueueCustomerReceiptSafely($result['order'], 'Successful', $wallet);
            }

            return [
                'outcome' => CableTvProviderInterface::OUTCOME_SUCCESS,
                'order' => $result['order'],
                'wallet' => $wallet,
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'Cable TV subscription activated successfully.',
            ];
        }

        if ($normalized['outcome'] === CableTvProviderInterface::OUTCOME_FAILED) {
            $refund = $this->walletLedgerService->refundFailedCableTvOrder(
                orderReference: $order->reference,
                failureReason: $normalized['message'],
                providerReference: $normalized['provider_reference'],
                sanitizedMetadata: $sanitizedMeta,
            );

            if (! ($refund['already_refunded'] ?? false)) {
                $this->enqueueCustomerReceiptSafely($refund['order'], 'Refunded', $refund['wallet']);
            }

            return [
                'outcome' => CableTvProviderInterface::OUTCOME_FAILED,
                'order' => $refund['order'],
                'wallet' => $refund['wallet'],
                'refunded' => true,
                'reversal_reference' => $refund['reversal_transaction']->reference,
                'message' => 'Cable TV provider could not complete the subscription. Your wallet has been refunded.',
            ];
        }

        // Pending / uncertain outcome — NEVER refund automatically!
        $pendingOrder = $this->walletLedgerService->markCableTvOrderUncertain(
            orderReference: $order->reference,
            reason: $normalized['message'],
            providerReference: $normalized['provider_reference'],
            sanitizedMetadata: $sanitizedMeta,
        );

        $wallet = Wallet::query()->where('user_id', $pendingOrder->user_id)->firstOrFail();

        return [
            'outcome' => CableTvProviderInterface::OUTCOME_PENDING,
            'order' => $pendingOrder,
            'wallet' => $wallet,
            'refunded' => false,
            'reversal_reference' => null,
            'message' => 'Cable TV subscription is pending provider confirmation.',
        ];
    }

    /**
     * Reconcile a pending Cable TV order by querying upstream provider status outside DB transactions.
     *
     * @return array{
     *     outcome: string,
     *     order: CableTvOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function reconcileOrder(string $orderReference): array
    {
        $order = CableTvOrder::query()->where('reference', trim($orderReference))->first();
        if ($order === null) {
            throw new WalletSettlementException('Cable TV order not found.', 'order_not_found', 404);
        }

        $wallet = Wallet::query()->where('user_id', $order->user_id)->firstOrFail();

        if ($order->status !== CableTvOrder::STATUS_PENDING) {
            return [
                'outcome' => $order->status === CableTvOrder::STATUS_SUCCESSFUL
                    ? CableTvProviderInterface::OUTCOME_SUCCESS
                    : CableTvProviderInterface::OUTCOME_FAILED,
                'order' => $order,
                'wallet' => $wallet,
                'refunded' => $order->status === CableTvOrder::STATUS_REVERSED,
                'reversal_reference' => is_array($order->metadata) ? ($order->metadata['reversal_reference'] ?? null) : null,
                'message' => 'Cable TV order is already finalized.',
            ];
        }

        try {
            $raw = $this->cableTvProvider->queryTransactionStatus($order->reference);
        } catch (CableTvProviderException $e) {
            if (! $e->isUncertain) {
                return $this->applyProviderOutcome($order->reference, [
                    'status' => CableTvProviderInterface::OUTCOME_FAILED,
                    'provider_reference' => $e->providerReference,
                    'message' => $e->getMessage(),
                ]);
            }

            $updated = $this->walletLedgerService->markCableTvOrderUncertain(
                orderReference: $order->reference,
                reason: $e->getMessage(),
                providerReference: $e->providerReference,
            );

            return [
                'outcome' => CableTvProviderInterface::OUTCOME_PENDING,
                'order' => $updated,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'Cable TV order remains pending provider confirmation.',
            ];
        }

        return $this->applyProviderOutcome($order->reference, $raw);
    }

    private function resolveActiveProvider(string $providerCode): CableTvProvider
    {
        $code = strtoupper(trim($providerCode));

        if (! in_array($code, CableTvProvider::SUPPORTED_CODES, true)) {
            throw new WalletSettlementException('Unsupported Cable TV provider.', 'unsupported_provider', 422);
        }

        $provider = CableTvProvider::query()
            ->where('code', $code)
            ->where('active', true)
            ->first();

        if ($provider === null) {
            throw new WalletSettlementException(
                'Selected Cable TV provider is currently unavailable.',
                'provider_unavailable',
                422,
            );
        }

        return $provider;
    }

    private function resolveActivePackage(
        CableTvProvider $provider,
        ?string $packageCode,
        ?string $packageId,
    ): CableTvPackage {
        $query = CableTvPackage::query();

        if ($packageCode !== null && trim($packageCode) !== '') {
            $query->where('code', trim($packageCode));
        } elseif ($packageId !== null && trim($packageId) !== '') {
            $query->where('id', trim($packageId));
        } else {
            throw new WalletSettlementException('A valid Cable TV package is required.', 'package_required', 422);
        }

        $package = $query->first();
        if ($package === null || ! $package->active) {
            throw new WalletSettlementException(
                'Selected Cable TV package is unavailable or inactive.',
                'package_unavailable',
                422,
            );
        }

        if ($package->cable_tv_provider_id !== $provider->id) {
            throw new WalletSettlementException(
                'Selected package does not belong to the specified Cable TV provider.',
                'package_provider_mismatch',
                422,
            );
        }

        return $package;
    }

    private function assertPreFlightEligibility(User $user, int $totalChargedKobo): void
    {
        if (! in_array(strtolower(trim((string) $user->status)), self::ELIGIBLE_USER_STATUSES, true)) {
            throw new WalletSettlementException(
                'Your account is not eligible to pay Cable TV subscriptions.',
                'user_not_eligible',
                403,
            );
        }

        $wallet = Wallet::query()->where('user_id', $user->id)->first();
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

        if ((int) $wallet->available_balance_kobo < $totalChargedKobo) {
            throw new WalletSettlementException(
                'Insufficient wallet balance.',
                'insufficient_balance',
                422,
            );
        }
    }

    /**
     * @param  callable(): array<string, mixed>  $vendCall
     * @return array{
     *     outcome: string,
     *     order: CableTvOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    private function dispatchAndSettleVend(CableTvOrder $order, Wallet $wallet, callable $vendCall): array
    {
        try {
            $rawResponse = $vendCall();
        } catch (CableTvProviderException $e) {
            Log::warning('Cable TV provider exception during subscription vending.', [
                'reference' => $order->reference,
                'provider' => $this->cableTvProvider->providerName(),
                'uncertain' => $e->isUncertain,
                'http_status' => $e->httpStatus,
            ]);

            if (! $e->isUncertain) {
                $refund = $this->walletLedgerService->refundFailedCableTvOrder(
                    orderReference: $order->reference,
                    failureReason: $e->getMessage(),
                    providerReference: $e->providerReference,
                    sanitizedMetadata: [
                        'provider' => $this->cableTvProvider->providerName(),
                        'provider_status' => 'confirmed_failure',
                    ],
                );

                return [
                    'outcome' => CableTvProviderInterface::OUTCOME_FAILED,
                    'order' => $refund['order'],
                    'wallet' => $refund['wallet'],
                    'refunded' => true,
                    'reversal_reference' => $refund['reversal_transaction']->reference,
                    'message' => 'Cable TV provider could not complete the subscription. Your wallet has been refunded.',
                ];
            }

            $pendingOrder = $this->walletLedgerService->markCableTvOrderUncertain(
                orderReference: $order->reference,
                reason: $e->getMessage(),
                providerReference: $e->providerReference,
                sanitizedMetadata: [
                    'provider' => $this->cableTvProvider->providerName(),
                    'provider_status' => 'uncertain_timeout_or_error',
                ],
            );

            return [
                'outcome' => CableTvProviderInterface::OUTCOME_PENDING,
                'order' => $pendingOrder,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'Cable TV subscription submitted and is pending confirmation. Do not retry with a new reference until resolved.',
            ];
        } catch (Throwable $e) {
            Log::error('Unexpected error during Cable TV vending; marking pending reconciliation.', [
                'reference' => $order->reference,
                'provider' => $this->cableTvProvider->providerName(),
                'exception' => $e::class,
            ]);

            $pendingOrder = $this->walletLedgerService->markCableTvOrderUncertain(
                orderReference: $order->reference,
                reason: 'Uncertain provider communication error.',
                sanitizedMetadata: [
                    'provider' => $this->cableTvProvider->providerName(),
                    'provider_status' => 'uncertain_exception',
                ],
            );

            return [
                'outcome' => CableTvProviderInterface::OUTCOME_PENDING,
                'order' => $pendingOrder,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'Cable TV subscription is pending confirmation due to a temporary communication issue.',
            ];
        }

        return $this->applyProviderOutcome($order->reference, $rawResponse);
    }

    private function generateUniqueOrderReference(): string
    {
        $dateStamp = now()->format('Ymd');

        do {
            $candidate = sprintf('DMS-CBL-%s-%s', $dateStamp, strtoupper(Str::random(10)));
        } while (
            DB::table('cable_tv_orders')->where('reference', $candidate)->exists()
            || DB::table('wallet_transactions')->where('reference', $candidate)->exists()
        );

        return $candidate;
    }

    private function enqueueCustomerReceiptSafely(CableTvOrder $order, string $statusLabel, Wallet $wallet): void
    {
        try {
            $user = User::query()->find($order->user_id);
            if ($user === null || $user->email_verified_at === null || trim((string) $user->email) === '') {
                return;
            }
            app(\App\Services\Notifications\NotificationOutboxService::class)->enqueueTransactionNotification(
                user: $user,
                orderReference: (string) $order->reference,
                serviceLabel: strtoupper((string) $order->provider_code) . ' Cable TV',
                totalChargedKobo: (int) $order->total_charged_kobo,
                status: $statusLabel,
                channel: \App\Models\NotificationOutbox::CHANNEL_EMAIL,
                recipient: (string) $order->smartcard_number,
                balanceAfterKobo: (int) $wallet->available_balance_kobo,
                planDetail: $order->package_name ? (string) $order->package_name : null,
            );
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('Failed to enqueue cable TV customer receipt email.', [
                'reference' => $order->reference,
                'error' => $e->getMessage(),
            ]);
        }
    }
}
