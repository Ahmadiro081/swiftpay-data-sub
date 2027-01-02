<?php

namespace App\Services\Vtu;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\VtuProviderException;
use App\Exceptions\WalletSettlementException;
use App\Models\AuditLog;
use App\Models\User;
use App\Models\VtuOrder;
use App\Models\VtuProduct;
use App\Models\Wallet;
use App\Services\Notifications\Email\BrandedEmailTemplate;
use App\Services\Notifications\NotificationOutboxService;
use App\Services\WalletLedgerService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

class VtuPurchaseService
{
    public function __construct(
        private readonly VtuProviderInterface $vtuProvider,
        private readonly WalletLedgerService $walletLedgerService,
        private readonly VtuProviderResponseNormalizer $normalizer,
        private readonly ?VtuProviderResolver $providerResolver = null,
    ) {}

    /**
     * Purchase airtime: validate network/product server-side, debit atomically, call provider
     * outside DB transactions, and finalize, keep pending (uncertain), or atomically refund.
     *
     * @return array{
     *     outcome: string,
     *     order: VtuOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function purchaseAirtime(
        User $user,
        string $network,
        string $normalizedPhone,
        int $amountKobo,
        string $idempotencyKey,
    ): array {
        if (! in_array($network, VtuProduct::SUPPORTED_NETWORKS, true)) {
            throw new WalletSettlementException('Unsupported network selected.', 'unsupported_network', 422);
        }

        $product = VtuProduct::query()
            ->where('service', VtuProduct::SERVICE_AIRTIME)
            ->where('network', $network)
            ->where('active', true)
            ->forActiveVtuEnvironment($this->vtuProvider->providerName())
            ->first();

        if ($product === null) {
            throw new WalletSettlementException(
                sprintf('%s airtime service is currently unavailable.', $network),
                'product_unavailable',
                422,
            );
        }

        $this->assertProductAllowedForActiveProviderAndEnvironment($product);

        $feeKobo = max(0, (int) $product->fee_kobo);
        $totalChargedKobo = $amountKobo + $feeKobo;
        $reference = $this->generateUniqueOrderReference('SWP-AIR');
        $providerIdempotencyKey = $this->generateUuidV4();

        // 1. Atomic debit + Pending VtuOrder creation inside DB::transaction() with lockForUpdate().
        $debited = $this->walletLedgerService->debitForVtuOrder($user, [
            'reference' => $reference,
            'idempotency_key' => $idempotencyKey,
            'product_id' => $product->id,
            'service' => VtuOrder::SERVICE_AIRTIME,
            'network' => $network,
            'recipient' => $normalizedPhone,
            'amount_kobo' => $amountKobo,
            'fee_kobo' => $feeKobo,
            'total_charged_kobo' => $totalChargedKobo,
            'reseller_margin_kobo' => 0,
            'description' => sprintf('%s airtime purchase for %s (%s)', $network, $normalizedPhone, $reference),
            'metadata' => [
                'product_code' => $product->code,
                'product_name' => $product->name,
                'provider' => $this->vtuProvider->providerName(),
                'provider_idempotency_key' => $providerIdempotencyKey,
            ],
        ]);

        // 2. Call external VTU provider OUTSIDE any database transaction.
        return $this->dispatchAndSettleProviderCall(
            order: $debited['order'],
            wallet: $debited['wallet'],
            providerCall: fn () => $this->vtuProvider->purchaseAirtime(
                network: $network,
                phone: $normalizedPhone,
                amountKobo: $amountKobo,
                reference: $reference,
                options: [
                    'product_code' => $product->provider_code ?: $product->code,
                    'provider_idempotency_key' => $providerIdempotencyKey,
                ],
            ),
        );
    }

    /**
     * Purchase a mobile data bundle using server-authoritative pricing from vtu_products.
     *
     * @return array{
     *     outcome: string,
     *     order: VtuOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function purchaseData(
        User $user,
        ?string $productCode,
        ?string $productId,
        ?string $expectedNetwork,
        string $normalizedPhone,
        string $idempotencyKey,
    ): array {
        $query = VtuProduct::query()->where('service', VtuProduct::SERVICE_DATA);

        if ($productCode !== null && trim($productCode) !== '') {
            $query->where('code', trim($productCode));
        } elseif ($productId !== null && trim($productId) !== '') {
            $query->where('id', trim($productId));
        } else {
            throw new WalletSettlementException('A valid data plan product is required.', 'product_required', 422);
        }

        $product = $query->first();
        if ($product === null || ! $product->active) {
            throw new WalletSettlementException(
                'Selected data plan is unavailable or inactive.',
                'product_unavailable',
                422,
            );
        }

        if (! in_array((string) $product->network, VtuProduct::SUPPORTED_NETWORKS, true)) {
            throw new WalletSettlementException('Selected data plan has an unsupported network.', 'unsupported_network', 422);
        }

        if ($expectedNetwork !== null && trim($expectedNetwork) !== '' && $product->network !== trim($expectedNetwork)) {
            throw new WalletSettlementException(
                'Selected data plan does not belong to the specified network.',
                'network_mismatch',
                422,
            );
        }

        $dataProvider = $this->resolveDataProvider();
        $this->assertProductAllowedForActiveProviderAndEnvironment($product, $dataProvider->providerName());

        // Authoritative server-side price lookup; client prices are never accepted.
        $amountKobo = $product->resolvePriceKoboForUser($user);
        if ($amountKobo <= 0) {
            throw new WalletSettlementException(
                'Selected data plan pricing is invalid.',
                'invalid_product_pricing',
                422,
            );
        }

        $feeKobo = max(0, (int) $product->fee_kobo);
        $totalChargedKobo = $amountKobo + $feeKobo;
        $resellerMarginKobo = max(0, (int) $product->customer_price_kobo - $amountKobo);
        $reference = $this->generateUniqueOrderReference('SWP-DAT');
        $providerPlanCode = (string) ($product->provider_code ?: $product->code);
        $providerIdempotencyKey = $this->generateUuidV4();

        // 1. Atomic debit + Pending VtuOrder creation inside DB::transaction() with lockForUpdate().
        $debited = $this->walletLedgerService->debitForVtuOrder($user, [
            'reference' => $reference,
            'idempotency_key' => $idempotencyKey,
            'product_id' => $product->id,
            'service' => VtuOrder::SERVICE_DATA,
            'network' => $product->network,
            'recipient' => $normalizedPhone,
            'amount_kobo' => $amountKobo,
            'fee_kobo' => $feeKobo,
            'total_charged_kobo' => $totalChargedKobo,
            'reseller_margin_kobo' => $resellerMarginKobo,
            'description' => sprintf('%s %s data purchase for %s (%s)', $product->network, $product->name, $normalizedPhone, $reference),
            'metadata' => [
                'product_code' => $product->code,
                'product_name' => $product->name,
                'allowance_label' => $product->allowance_label,
                'validity_days' => $product->validity_days,
                'provider' => $dataProvider->providerName(),
                'provider_idempotency_key' => $providerIdempotencyKey,
            ],
        ]);

        // 2. Call external VTU provider OUTSIDE any database transaction.
        return $this->dispatchAndSettleProviderCall(
            order: $debited['order'],
            wallet: $debited['wallet'],
            providerCall: fn () => $dataProvider->purchaseData(
                network: (string) $product->network,
                phone: $normalizedPhone,
                planCode: $providerPlanCode,
                reference: $reference,
                options: [
                    'amount_kobo' => $amountKobo,
                    'product_code' => $product->code,
                    'provider_idempotency_key' => $providerIdempotencyKey,
                ],
            ),
            provider: $dataProvider,
        );
    }

    /**
     * Apply a normalized provider outcome (from synchronous purchase, callback, or reconciliation)
     * idempotently so duplicate callbacks/retries never cause duplicate debits or refunds.
     *
     * @param  array<string, mixed>  $rawProviderResponse
     * @return array{
     *     outcome: string,
     *     order: VtuOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function applyProviderOutcome(
        string $orderReference,
        array $rawProviderResponse,
        ?VtuProviderInterface $provider = null,
    ): array {
        $resolvedProvider = $provider ?? $this->resolveProviderForOrderReference($orderReference);
        $providerName = $resolvedProvider->providerName();

        $normalized = $this->normalizer->normalize($rawProviderResponse);
        $sanitizedMeta = $this->normalizer->sanitizeMetadata([
            'provider' => $providerName,
            'provider_status' => $normalized['provider_status'],
            'provider_message' => $normalized['message'],
        ]);

        if ($normalized['outcome'] === VtuProviderInterface::OUTCOME_SUCCESS) {
            $result = $this->walletLedgerService->finalizeVtuOrderSuccess(
                orderReference: $orderReference,
                providerReference: $normalized['provider_reference'],
                sanitizedMetadata: $sanitizedMeta,
            );

            $wallet = Wallet::query()->where('user_id', $result['order']->user_id)->firstOrFail();
            if ($result['updated']) {
                $this->recordVtuAuditLog('vtu.order.completed', $result['order'], [
                    'provider' => $providerName,
                    'outcome' => VtuProviderInterface::OUTCOME_SUCCESS,
                ]);

                try {
                    $settings = app(\App\Services\Operations\PlatformSettingsService::class)->get();
                    $pct = (float) ($settings['referral_commission_percent'] ?? 0);
                    if ($pct > 0) {
                        $this->walletLedgerService->creditReferralCommissionForVtuOrder($result['order'], $pct);
                    }
                } catch (\Throwable) {
                    // Best-effort commission payout; never fail a completed VTU order.
                }

                $this->enqueueCustomerReceiptSafely($result['order'], 'Successful', $wallet);
            }

            return [
                'outcome' => VtuProviderInterface::OUTCOME_SUCCESS,
                'order' => $result['order'],
                'wallet' => $wallet,
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'VTU order completed successfully.',
            ];
        }

        if ($normalized['outcome'] === VtuProviderInterface::OUTCOME_FAILED) {
            $refund = $this->walletLedgerService->refundFailedVtuOrder(
                orderReference: $orderReference,
                failureReason: $normalized['message'],
                providerReference: $normalized['provider_reference'],
                sanitizedMetadata: $sanitizedMeta,
            );

            if (! $refund['already_refunded']) {
                $this->recordVtuAuditLog('vtu.order.failed_refunded', $refund['order'], [
                    'provider' => $providerName,
                    'outcome' => VtuProviderInterface::OUTCOME_FAILED,
                    'reversal_reference' => $refund['reversal_transaction']->reference,
                ]);
                $this->notifyAdminsOfOrderAttention(
                    $refund['order'],
                    VtuProviderInterface::OUTCOME_FAILED,
                    $normalized['message'],
                    $providerName,
                );
                $this->enqueueCustomerReceiptSafely($refund['order'], 'Refunded', $refund['wallet']);
            }

            return [
                'outcome' => VtuProviderInterface::OUTCOME_FAILED,
                'order' => $refund['order'],
                'wallet' => $refund['wallet'],
                'refunded' => true,
                'reversal_reference' => $refund['reversal_transaction']->reference,
                'message' => 'VTU provider could not complete the order. Your wallet has been refunded.',
            ];
        }

        // Pending / uncertain outcome — NEVER refund automatically!
        $order = $this->walletLedgerService->markVtuOrderUncertain(
            orderReference: $orderReference,
            reason: $normalized['message'],
            providerReference: $normalized['provider_reference'],
            sanitizedMetadata: $sanitizedMeta,
        );

        $wallet = Wallet::query()->where('user_id', $order->user_id)->firstOrFail();
        $this->recordVtuAuditLog('vtu.order.pending', $order, [
            'provider' => $providerName,
            'outcome' => VtuProviderInterface::OUTCOME_PENDING,
        ]);
        $this->notifyAdminsOfOrderAttention(
            $order,
            VtuProviderInterface::OUTCOME_PENDING,
            $normalized['message'],
            $providerName,
        );

        return [
            'outcome' => VtuProviderInterface::OUTCOME_PENDING,
            'order' => $order,
            'wallet' => $wallet,
            'refunded' => false,
            'reversal_reference' => null,
            'message' => 'VTU order is pending provider confirmation.',
        ];
    }

    /**
     * Reconcile a pending VTU order by querying upstream provider status outside DB transactions.
     *
     * @return array{
     *     outcome: string,
     *     order: VtuOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function reconcileOrder(string $orderReference): array
    {
        $order = VtuOrder::query()->where('reference', trim($orderReference))->first();
        if ($order === null) {
            throw new WalletSettlementException('VTU order not found.', 'order_not_found', 404);
        }

        $wallet = Wallet::query()->where('user_id', $order->user_id)->firstOrFail();

        if ($order->status !== VtuOrder::STATUS_PENDING) {
            return [
                'outcome' => $order->status === VtuOrder::STATUS_SUCCESSFUL
                    ? VtuProviderInterface::OUTCOME_SUCCESS
                    : VtuProviderInterface::OUTCOME_FAILED,
                'order' => $order,
                'wallet' => $wallet,
                'refunded' => $order->status === VtuOrder::STATUS_REVERSED,
                'reversal_reference' => is_array($order->metadata) ? ($order->metadata['reversal_reference'] ?? null) : null,
                'message' => 'VTU order is already finalized.',
            ];
        }

        $orderProvider = $this->resolveProviderForOrder($order);

        // Always query upstream using the original persisted provider_idempotency_key (never generate a new one,
        // and never confuse provider_reference with provider_idempotency_key).
        $providerIdempotencyKey = is_array($order->metadata) && is_string($order->metadata['provider_idempotency_key'] ?? null)
            ? trim($order->metadata['provider_idempotency_key'])
            : '';

        $lookupIdentifier = match ($orderProvider->providerName()) {
            'vtu_ng' => $providerIdempotencyKey !== '' ? $providerIdempotencyKey : $order->reference,
            'amigo' => is_string($order->provider_reference) && trim($order->provider_reference) !== ''
                ? trim($order->provider_reference)
                : $order->reference,
            default => $order->reference,
        };

        try {
            $rawResponse = $orderProvider->queryTransactionStatus($lookupIdentifier);
        } catch (VtuProviderException $e) {
            if (! $e->isUncertain) {
                return $this->applyProviderOutcome($order->reference, [
                    'status' => VtuProviderInterface::OUTCOME_FAILED,
                    'provider_reference' => $e->providerReference,
                    'message' => $e->getMessage(),
                ], $orderProvider);
            }

            $updated = $this->walletLedgerService->markVtuOrderUncertain(
                orderReference: $order->reference,
                reason: $e->getMessage(),
                providerReference: $e->providerReference,
            );

            return [
                'outcome' => VtuProviderInterface::OUTCOME_PENDING,
                'order' => $updated,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'VTU order status remains pending provider confirmation.',
            ];
        }

        return $this->applyProviderOutcome($order->reference, $rawResponse, $orderProvider);
    }

    /**
     * Execute the outbound VTU provider call outside any DB transaction and apply its outcome safely.
     *
     * @param  callable(): array<string, mixed>  $providerCall
     * @return array{
     *     outcome: string,
     *     order: VtuOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    private function dispatchAndSettleProviderCall(
        VtuOrder $order,
        Wallet $wallet,
        callable $providerCall,
        ?VtuProviderInterface $provider = null,
    ): array {
        $resolvedProvider = $provider ?? $this->vtuProvider;
        $providerName = $resolvedProvider->providerName();

        try {
            $rawResponse = $providerCall();
        } catch (VtuProviderException $e) {
            Log::warning('VTU provider exception during order fulfillment.', [
                'reference' => $order->reference,
                'provider' => $providerName,
                'uncertain' => $e->isUncertain,
                'http_status' => $e->httpStatus,
            ]);

            if (! $e->isUncertain) {
                $refund = $this->walletLedgerService->refundFailedVtuOrder(
                    orderReference: $order->reference,
                    failureReason: $e->getMessage(),
                    providerReference: $e->providerReference,
                    sanitizedMetadata: [
                        'provider' => $providerName,
                        'provider_status' => 'confirmed_failure',
                    ],
                );

                if (! $refund['already_refunded']) {
                    $this->recordVtuAuditLog('vtu.order.failed_refunded', $refund['order'], [
                        'provider' => $providerName,
                        'outcome' => VtuProviderInterface::OUTCOME_FAILED,
                        'reversal_reference' => $refund['reversal_transaction']->reference,
                    ]);
                }

                return [
                    'outcome' => VtuProviderInterface::OUTCOME_FAILED,
                    'order' => $refund['order'],
                    'wallet' => $refund['wallet'],
                    'refunded' => true,
                    'reversal_reference' => $refund['reversal_transaction']->reference,
                    'message' => 'VTU provider could not complete the order. Your wallet has been refunded.',
                ];
            }

            // Uncertain failure (timeout, network drop, 5xx) — keep Pending and NEVER auto-refund!
            $pendingOrder = $this->walletLedgerService->markVtuOrderUncertain(
                orderReference: $order->reference,
                reason: $e->getMessage(),
                providerReference: $e->providerReference,
                sanitizedMetadata: [
                    'provider' => $providerName,
                    'provider_status' => 'uncertain_timeout_or_error',
                ],
            );

            $this->recordVtuAuditLog('vtu.order.pending', $pendingOrder, [
                'provider' => $providerName,
                'outcome' => VtuProviderInterface::OUTCOME_PENDING,
                'reason' => 'uncertain_timeout_or_error',
            ]);

            return [
                'outcome' => VtuProviderInterface::OUTCOME_PENDING,
                'order' => $pendingOrder,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'VTU order submitted and is pending confirmation. Do not retry with a new reference until status is resolved.',
            ];
        } catch (Throwable $e) {
            // Unexpected runtime/transport throwables are treated as uncertain — never auto-refund blindly.
            Log::error('Unexpected error during VTU provider dispatch; marking order pending reconciliation.', [
                'reference' => $order->reference,
                'provider' => $providerName,
                'exception' => $e::class,
            ]);

            $pendingOrder = $this->walletLedgerService->markVtuOrderUncertain(
                orderReference: $order->reference,
                reason: 'Uncertain provider communication error.',
                sanitizedMetadata: [
                    'provider' => $providerName,
                    'provider_status' => 'uncertain_exception',
                ],
            );

            $this->recordVtuAuditLog('vtu.order.pending', $pendingOrder, [
                'provider' => $providerName,
                'outcome' => VtuProviderInterface::OUTCOME_PENDING,
                'reason' => 'uncertain_exception',
            ]);

            return [
                'outcome' => VtuProviderInterface::OUTCOME_PENDING,
                'order' => $pendingOrder,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'VTU order is pending confirmation due to a temporary communication issue.',
            ];
        }

        return $this->applyProviderOutcome($order->reference, $rawResponse, $resolvedProvider);
    }

    /**
     * Validate product provider and environment before debiting the wallet or dispatching upstream.
     * Legacy products with null provider/environment remain allowed for backward compatibility.
     */
    private function assertProductAllowedForActiveProviderAndEnvironment(
        VtuProduct $product,
        ?string $targetProviderName = null,
    ): void {
        $productProvider = strtolower(trim((string) ($product->provider ?? '')));
        $activeProvider = strtolower(trim($targetProviderName ?? $this->vtuProvider->providerName()));
        $effectiveProvider = $productProvider !== '' ? $productProvider : ($activeProvider !== '' ? $activeProvider : null);

        $productEnvironment = strtolower(trim((string) ($product->environment ?? '')));
        if ($productEnvironment !== '') {
            if ($productEnvironment === VtuProduct::ENV_SANDBOX) {
                if (app()->isProduction()) {
                    throw new WalletSettlementException(
                        'Sandbox VTU products cannot be purchased in production.',
                        'sandbox_product_blocked',
                        422,
                    );
                }

                if (! VtuProduct::allowsSandboxCatalog($effectiveProvider)) {
                    throw new WalletSettlementException(
                        'Sandbox VTU products are not available in the active provider environment.',
                        'product_environment_mismatch',
                        422,
                    );
                }
            } elseif ($productEnvironment === VtuProduct::ENV_PRODUCTION) {
                if (VtuProduct::allowsSandboxCatalog($effectiveProvider)) {
                    throw new WalletSettlementException(
                        'Production VTU products cannot be purchased while the provider is in sandbox mode.',
                        'product_environment_mismatch',
                        422,
                    );
                }
            } else {
                throw new WalletSettlementException(
                    'Selected VTU product has an unsupported environment.',
                    'product_environment_mismatch',
                    422,
                );
            }
        }

        if ($productProvider !== '') {

            if ($activeProvider === '' || $activeProvider === 'null') {
                throw new WalletSettlementException(
                    'Selected VTU product requires an active matching VTU provider.',
                    'product_provider_mismatch',
                    422,
                );
            }

            if ($activeProvider !== 'mock' && $productProvider !== $activeProvider) {
                throw new WalletSettlementException(
                    'Selected VTU product does not match the active VTU provider.',
                    'product_provider_mismatch',
                    422,
                );
            }
        }
    }

    private function generateUniqueOrderReference(string $prefix): string
    {
        $dateStamp = now()->format('Ymd');

        do {
            $candidate = sprintf('%s-%s-%s', $prefix, $dateStamp, strtoupper(Str::random(10)));
        } while (
            DB::table('vtu_orders')->where('reference', $candidate)->exists()
            || DB::table('wallet_transactions')->where('reference', $candidate)->exists()
        );

        return $candidate;
    }

    private function generateUuidV4(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);

        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
    }

    /**
     * @param  array<string, mixed>  $extra
     */
    private function recordVtuAuditLog(string $action, VtuOrder $order, array $extra = []): void
    {
        try {
            $recipient = (string) $order->recipient;
            $maskedRecipient = strlen($recipient) >= 7
                ? substr($recipient, 0, 4) . '***' . substr($recipient, -4)
                : '***';

            AuditLog::create([
                'actor_id' => $order->user_id,
                'action' => $action,
                'entity_type' => 'vtu_order',
                'entity_id' => $order->id,
                'new_values' => array_merge([
                    'reference' => $order->reference,
                    'service' => $order->service,
                    'network' => $order->network,
                    'recipient_masked' => $maskedRecipient,
                    'amount_kobo' => $order->amount_kobo,
                    'fee_kobo' => $order->fee_kobo,
                    'total_charged_kobo' => $order->total_charged_kobo,
                    'status' => $order->status,
                ], $extra),
            ]);
        } catch (Throwable $e) {
            Log::warning('Failed to persist VTU order audit log entry.', [
                'reference' => $order->reference,
                'exception' => $e::class,
            ]);
        }
    }

    /**
     * Notify active Admin and Super Admin accounts when a customer VTU order
     * requires attention (pending upstream confirmation or failed due to vendor
     * availability / balance) without altering database schema or failing checkout.
     */
    private function notifyAdminsOfOrderAttention(
        VtuOrder $order,
        string $outcome,
        string $reason,
        ?string $providerName = null,
    ): void {
        try {
            $outboxService = app(NotificationOutboxService::class);
            $admins = User::query()
                ->whereIn('role', ['admin', 'super_admin'])
                ->whereRaw('LOWER(status) = ?', ['active'])
                ->get(['id', 'full_name', 'email']);

            if ($admins->isEmpty()) {
                return;
            }

            $customer = User::query()->find($order->user_id, ['id', 'full_name', 'email', 'phone']);
            $amountNgn = number_format(((int) $order->amount_kobo) / 100, 2);
            $serviceLabel = strtoupper((string) $order->service);
            $isPending = $outcome === VtuProviderInterface::OUTCOME_PENDING;
            $subject = $isPending
                ? "Action Needed: Pending {$order->network} {$serviceLabel} Order ({$order->reference})"
                : "Vendor Alert: Failed {$order->network} {$serviceLabel} Order ({$order->reference})";

            $customerLine = $customer !== null
                ? "{$customer->full_name} ({$customer->email})"
                : "User ID {$order->user_id}";

            $bodyText = sprintf(
                "%s\n\nOrder Reference: %s\nService: %s (%s)\nAmount: ₦%s\nRecipient: %s\nCustomer: %s\nProvider: %s\nReason: %s\n\nPlease check your vendor dashboard balance/availability and reconcile this order if pending.",
                $isPending
                    ? 'A customer VTU order is currently PENDING upstream confirmation.'
                    : 'A customer VTU order FAILED at the upstream vendor and was refunded.',
                $order->reference,
                $serviceLabel,
                $order->network,
                $amountNgn,
                $order->recipient,
                $customerLine,
                $providerName ?? $this->vtuProvider->providerName(),
                mb_substr(trim($reason), 0, 220),
            );

            $alertHtml = BrandedEmailTemplate::render([
                'heading' => $isPending ? 'Pending VTU order alert' : 'Failed VTU order alert',
                'preheader' => $subject,
                'greeting' => 'Hello Admin,',
                'paragraphs' => [
                    $isPending
                        ? 'A customer VTU order is pending upstream confirmation.'
                        : 'A customer VTU order failed at the upstream vendor and was refunded.',
                ],
                'details' => [
                    ['label' => 'Service', 'value' => "{$serviceLabel} ({$order->network})"],
                    ['label' => 'Recipient', 'value' => (string) $order->recipient],
                    ['label' => 'Amount', 'value' => "₦{$amountNgn}"],
                    ['label' => 'Status', 'value' => $isPending ? 'Pending' : 'Failed / Reversed'],
                    ['label' => 'Reference', 'value' => (string) $order->reference],
                    ['label' => 'Provider', 'value' => (string) ($providerName ?? $this->vtuProvider->providerName())],
                ],
                'footnote' => 'Reason: ' . mb_substr(trim($reason), 0, 220),
            ]);

            foreach ($admins as $admin) {
                $email = trim((string) ($admin->email ?? ''));
                if ($email === '' || ! filter_var($email, FILTER_VALIDATE_EMAIL)) {
                    continue;
                }

                $enqueued = $outboxService->enqueue(
                    channel: 'email',
                    eventType: 'admin_vtu_order_alert',
                    recipient: $email,
                    payload: [
                        'text_body' => $bodyText,
                        'html_body' => $alertHtml,
                        'order_reference' => $order->reference,
                        'outcome' => $outcome,
                    ],
                    idempotencyKey: "admin-vtu-alert:{$order->reference}:{$outcome}:{$admin->id}",
                    user: $admin,
                    subject: $subject,
                    relatedEntityType: 'vtu_order',
                    relatedEntityId: (string) $order->id,
                );

                if ($enqueued['created']) {
                    try {
                        $outboxService->dispatch((string) $enqueued['outbox']->id, true);
                    } catch (Throwable $dispatchError) {
                        Log::warning('Immediate admin VTU alert dispatch deferred to scheduler.', [
                            'order_reference' => $order->reference,
                            'exception' => $dispatchError::class,
                        ]);
                    }
                }
            }
        } catch (Throwable $e) {
            Log::warning('Failed to enqueue admin VTU order attention alert.', [
                'reference' => $order->reference,
                'exception' => $e::class,
            ]);
        }
    }

    private function enqueueCustomerReceiptSafely(VtuOrder $order, string $statusLabel, Wallet $wallet): void
    {
        try {
            $user = User::query()->find($order->user_id);
            if ($user === null || $user->email_verified_at === null || trim((string) $user->email) === '') {
                return;
            }
            $order->loadMissing('product:id,name');
            $serviceLabel = strtoupper((string) $order->network) . ' ' . ucfirst((string) $order->service);
            app(NotificationOutboxService::class)->enqueueTransactionNotification(
                user: $user,
                orderReference: (string) $order->reference,
                serviceLabel: $serviceLabel,
                totalChargedKobo: (int) $order->amount_kobo,
                status: $statusLabel,
                channel: \App\Models\NotificationOutbox::CHANNEL_EMAIL,
                recipient: (string) $order->recipient,
                balanceAfterKobo: (int) $wallet->available_balance_kobo,
                planDetail: $order->product?->name ? (string) $order->product->name : null,
            );
        } catch (Throwable $e) {
            Log::warning('Failed to enqueue VTU customer receipt email.', [
                'reference' => $order->reference,
                'error' => $e->getMessage(),
            ]);
        }
    }

    private function resolveDataProvider(): VtuProviderInterface
    {
        $resolver = $this->providerResolver ?? app(VtuProviderResolver::class);

        return $resolver->resolveForDataPurchase();
    }

    private function resolveProviderForOrder(VtuOrder $order): VtuProviderInterface
    {
        $recorded = is_array($order->metadata) && is_string($order->metadata['provider'] ?? null)
            ? trim($order->metadata['provider'])
            : null;

        $resolver = $this->providerResolver ?? app(VtuProviderResolver::class);

        return $resolver->resolveByName($recorded);
    }

    private function resolveProviderForOrderReference(string $orderReference): VtuProviderInterface
    {
        $order = VtuOrder::query()->where('reference', trim($orderReference))->first(['id', 'metadata']);

        return $order !== null ? $this->resolveProviderForOrder($order) : $this->vtuProvider;
    }
}
