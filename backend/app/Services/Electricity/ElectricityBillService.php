<?php

namespace App\Services\Electricity;

use App\Contracts\Integrations\ElectricityProviderInterface;
use App\Exceptions\ElectricityProviderException;
use App\Exceptions\WalletSettlementException;
use App\Models\ElectricityOrder;
use App\Models\ElectricityProvider;
use App\Models\User;
use App\Models\Wallet;
use App\Services\WalletLedgerService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

class ElectricityBillService
{
    /**
     * @var list<string>
     */
    private const ELIGIBLE_USER_STATUSES = [
        'active',
        'pending verification',
    ];

    public function __construct(
        private readonly ElectricityProviderInterface $electricityProvider,
        private readonly WalletLedgerService $walletLedgerService,
        private readonly ElectricityProviderResponseNormalizer $normalizer,
    ) {}

    /**
     * Validate a prepaid or postpaid meter against an active Nigerian DisCo.
     *
     * @return array{
     *     disco: ElectricityProvider,
     *     meter_number: string,
     *     meter_type: string,
     *     customer_name: string,
     *     customer_address: ?string,
     *     tariff_class: ?string,
     *     message: string
     * }
     */
    public function validateMeter(string $discoCode, string $meterNumber, string $meterType): array
    {
        $disco = $this->resolveEligibleDisco($discoCode, $meterType);
        $providerDiscoCode = (string) ($disco->provider_code ?: $disco->code);

        $raw = $this->electricityProvider->verifyMeter(
            discoCode: $providerDiscoCode,
            meterNumber: $meterNumber,
            meterType: $meterType,
        );

        $normalized = $this->normalizer->normalizeMeterVerification($raw);
        if (! $normalized['valid'] || $normalized['customer_name'] === null) {
            throw new WalletSettlementException(
                $normalized['message'],
                'invalid_meter',
                422,
            );
        }

        return [
            'disco' => $disco,
            'meter_number' => $meterNumber,
            'meter_type' => $meterType,
            'customer_name' => $normalized['customer_name'],
            'customer_address' => $normalized['customer_address'],
            'tariff_class' => $normalized['tariff_class'],
            'message' => $normalized['message'],
        ];
    }

    /**
     * Purchase prepaid electricity tokens or pay a postpaid bill atomically from wallet balance.
     *
     * External provider calls (meter validation and vending) run strictly OUTSIDE database transactions.
     *
     * @return array{
     *     outcome: string,
     *     order: ElectricityOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function purchase(
        User $user,
        string $discoCode,
        string $meterNumber,
        string $meterType,
        int $amountKobo,
        ?string $customerPhone,
        string $idempotencyKey,
    ): array {
        $disco = $this->resolveEligibleDisco($discoCode, $meterType);

        // Enforce server-authoritative DisCo min/max bounds and service fee.
        if ($amountKobo < (int) $disco->min_amount_kobo) {
            throw new WalletSettlementException(
                sprintf('Minimum electricity purchase for %s is ₦%s.', $disco->short_name, number_format((int) $disco->min_amount_kobo / 100)),
                'amount_below_minimum',
                422,
            );
        }

        if ($amountKobo > (int) $disco->max_amount_kobo) {
            throw new WalletSettlementException(
                sprintf('Maximum electricity purchase for %s is ₦%s.', $disco->short_name, number_format((int) $disco->max_amount_kobo / 100)),
                'amount_above_maximum',
                422,
            );
        }

        $feeKobo = max(0, (int) $disco->service_fee_kobo);
        $totalChargedKobo = $amountKobo + $feeKobo;

        // Pre-flight eligibility & balance check before invoking external meter verification.
        // Re-verified authoritatively under lockForUpdate() inside WalletLedgerService::debitForElectricityOrder().
        $this->assertPreFlightEligibility($user, $totalChargedKobo);

        // 1. Validate meter externally before debiting wallet (never trusts client customer_name).
        $verifiedMeter = $this->validateMeter($disco->code, $meterNumber, $meterType);

        $reference = $this->generateUniqueOrderReference();
        $providerDiscoCode = (string) ($disco->provider_code ?: $disco->code);

        // 2. Atomically debit wallet and create Pending ElectricityOrder inside DB::transaction().
        $debited = $this->walletLedgerService->debitForElectricityOrder($user, [
            'reference' => $reference,
            'idempotency_key' => $idempotencyKey,
            'electricity_provider_id' => $disco->id,
            'disco_code' => $disco->code,
            'meter_number' => $meterNumber,
            'meter_type' => $meterType,
            'customer_name' => $verifiedMeter['customer_name'],
            'customer_address' => $verifiedMeter['customer_address'],
            'customer_phone' => $customerPhone,
            'amount_kobo' => $amountKobo,
            'fee_kobo' => $feeKobo,
            'total_charged_kobo' => $totalChargedKobo,
            'provider_name' => $this->electricityProvider->providerName(),
            'description' => sprintf('%s %s electricity payment for meter %s (%s)', $disco->short_name, ucfirst($meterType), $meterNumber, $reference),
            'metadata' => $this->normalizer->sanitizeMetadata([
                'disco_name' => $disco->name,
                'tariff_class' => $verifiedMeter['tariff_class'],
            ]),
        ]);

        // 3. Dispatch vending request OUTSIDE any database transaction.
        return $this->dispatchAndSettleVend(
            order: $debited['order'],
            wallet: $debited['wallet'],
            vendCall: fn () => $this->electricityProvider->vendElectricity(
                discoCode: $providerDiscoCode,
                meterNumber: $meterNumber,
                meterType: $meterType,
                amountKobo: $amountKobo,
                reference: $reference,
                options: [
                    'customer_name' => $verifiedMeter['customer_name'],
                    'customer_phone' => $customerPhone,
                ],
            ),
        );
    }

    /**
     * Apply a raw provider outcome idempotently (safe for synchronous vend, callbacks, or reconciliation).
     *
     * @param  array<string, mixed>  $rawProviderResponse
     * @return array{
     *     outcome: string,
     *     order: ElectricityOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function applyProviderOutcome(string $orderReference, array $rawProviderResponse): array
    {
        $order = ElectricityOrder::query()->where('reference', trim($orderReference))->first();
        if ($order === null) {
            throw new WalletSettlementException('Electricity order not found.', 'order_not_found', 404);
        }

        $normalized = $this->normalizer->normalizeVendResponse($rawProviderResponse, $order->meter_type);
        $sanitizedMeta = $this->normalizer->sanitizeMetadata([
            'provider' => $this->electricityProvider->providerName(),
            'provider_status' => $normalized['provider_status'],
            'provider_message' => $normalized['message'],
        ]);

        if ($normalized['outcome'] === ElectricityProviderInterface::OUTCOME_SUCCESS) {
            $result = $this->walletLedgerService->finalizeElectricityOrderSuccess(
                orderReference: $order->reference,
                providerReference: $normalized['provider_reference'],
                token: $normalized['token'],
                units: $normalized['units'],
                sanitizedMetadata: $sanitizedMeta,
            );

            $wallet = Wallet::query()->where('user_id', $result['order']->user_id)->firstOrFail();
            if ($result['updated'] ?? true) {
                $this->enqueueCustomerReceiptSafely($result['order'], 'Successful', $wallet);
            }

            return [
                'outcome' => ElectricityProviderInterface::OUTCOME_SUCCESS,
                'order' => $result['order'],
                'wallet' => $wallet,
                'refunded' => false,
                'reversal_reference' => null,
                'message' => $order->meter_type === ElectricityProvider::METER_TYPE_PREPAID
                    ? 'Electricity token generated successfully.'
                    : 'Postpaid electricity bill paid successfully.',
            ];
        }

        if ($normalized['outcome'] === ElectricityProviderInterface::OUTCOME_FAILED) {
            $refund = $this->walletLedgerService->refundFailedElectricityOrder(
                orderReference: $order->reference,
                failureReason: $normalized['message'],
                providerReference: $normalized['provider_reference'],
                sanitizedMetadata: $sanitizedMeta,
            );

            if (! ($refund['already_refunded'] ?? false)) {
                $this->enqueueCustomerReceiptSafely($refund['order'], 'Refunded', $refund['wallet']);
            }

            return [
                'outcome' => ElectricityProviderInterface::OUTCOME_FAILED,
                'order' => $refund['order'],
                'wallet' => $refund['wallet'],
                'refunded' => true,
                'reversal_reference' => $refund['reversal_transaction']->reference,
                'message' => 'Electricity provider could not complete the payment. Your wallet has been refunded.',
            ];
        }

        // Pending / uncertain outcome — NEVER refund automatically!
        $pendingOrder = $this->walletLedgerService->markElectricityOrderUncertain(
            orderReference: $order->reference,
            reason: $normalized['message'],
            providerReference: $normalized['provider_reference'],
            sanitizedMetadata: $sanitizedMeta,
        );

        $wallet = Wallet::query()->where('user_id', $pendingOrder->user_id)->firstOrFail();

        return [
            'outcome' => ElectricityProviderInterface::OUTCOME_PENDING,
            'order' => $pendingOrder,
            'wallet' => $wallet,
            'refunded' => false,
            'reversal_reference' => null,
            'message' => 'Electricity payment is pending DisCo confirmation.',
        ];
    }

    /**
     * Reconcile a pending electricity order by querying upstream provider status outside DB transactions.
     *
     * @return array{
     *     outcome: string,
     *     order: ElectricityOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    public function reconcileOrder(string $orderReference): array
    {
        $order = ElectricityOrder::query()->where('reference', trim($orderReference))->first();
        if ($order === null) {
            throw new WalletSettlementException('Electricity order not found.', 'order_not_found', 404);
        }

        $wallet = Wallet::query()->where('user_id', $order->user_id)->firstOrFail();

        if ($order->status !== ElectricityOrder::STATUS_PENDING) {
            return [
                'outcome' => $order->status === ElectricityOrder::STATUS_SUCCESSFUL
                    ? ElectricityProviderInterface::OUTCOME_SUCCESS
                    : ElectricityProviderInterface::OUTCOME_FAILED,
                'order' => $order,
                'wallet' => $wallet,
                'refunded' => $order->status === ElectricityOrder::STATUS_REVERSED,
                'reversal_reference' => is_array($order->metadata) ? ($order->metadata['reversal_reference'] ?? null) : null,
                'message' => 'Electricity order is already finalized.',
            ];
        }

        try {
            $raw = $this->electricityProvider->queryTransactionStatus($order->reference);
        } catch (ElectricityProviderException $e) {
            if (! $e->isUncertain) {
                return $this->applyProviderOutcome($order->reference, [
                    'status' => ElectricityProviderInterface::OUTCOME_FAILED,
                    'provider_reference' => $e->providerReference,
                    'message' => $e->getMessage(),
                ]);
            }

            $updated = $this->walletLedgerService->markElectricityOrderUncertain(
                orderReference: $order->reference,
                reason: $e->getMessage(),
                providerReference: $e->providerReference,
            );

            return [
                'outcome' => ElectricityProviderInterface::OUTCOME_PENDING,
                'order' => $updated,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'Electricity order remains pending DisCo confirmation.',
            ];
        }

        return $this->applyProviderOutcome($order->reference, $raw);
    }

    private function resolveEligibleDisco(string $discoCode, string $meterType): ElectricityProvider
    {
        $code = strtoupper(trim($discoCode));
        $type = strtolower(trim($meterType));

        $disco = ElectricityProvider::query()
            ->where('code', $code)
            ->where('active', true)
            ->first();

        if ($disco === null) {
            throw new WalletSettlementException(
                'Selected electricity DisCo is unavailable or inactive.',
                'disco_unavailable',
                422,
            );
        }

        if (! $disco->supportsMeterType($type)) {
            throw new WalletSettlementException(
                sprintf('%s does not currently support %s meters.', $disco->short_name, $type),
                'meter_type_unsupported',
                422,
            );
        }

        return $disco;
    }

    private function assertPreFlightEligibility(User $user, int $totalChargedKobo): void
    {
        if (! in_array(strtolower(trim((string) $user->status)), self::ELIGIBLE_USER_STATUSES, true)) {
            throw new WalletSettlementException(
                'Your account is not eligible to pay electricity bills.',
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
     *     order: ElectricityOrder,
     *     wallet: Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }
     */
    private function dispatchAndSettleVend(ElectricityOrder $order, Wallet $wallet, callable $vendCall): array
    {
        try {
            $rawResponse = $vendCall();
        } catch (ElectricityProviderException $e) {
            Log::warning('Electricity provider exception during vending.', [
                'reference' => $order->reference,
                'provider' => $this->electricityProvider->providerName(),
                'uncertain' => $e->isUncertain,
                'http_status' => $e->httpStatus,
            ]);

            if (! $e->isUncertain) {
                $refund = $this->walletLedgerService->refundFailedElectricityOrder(
                    orderReference: $order->reference,
                    failureReason: $e->getMessage(),
                    providerReference: $e->providerReference,
                    sanitizedMetadata: [
                        'provider' => $this->electricityProvider->providerName(),
                        'provider_status' => 'confirmed_failure',
                    ],
                );

                return [
                    'outcome' => ElectricityProviderInterface::OUTCOME_FAILED,
                    'order' => $refund['order'],
                    'wallet' => $refund['wallet'],
                    'refunded' => true,
                    'reversal_reference' => $refund['reversal_transaction']->reference,
                    'message' => 'Electricity provider could not complete the payment. Your wallet has been refunded.',
                ];
            }

            $pendingOrder = $this->walletLedgerService->markElectricityOrderUncertain(
                orderReference: $order->reference,
                reason: $e->getMessage(),
                providerReference: $e->providerReference,
                sanitizedMetadata: [
                    'provider' => $this->electricityProvider->providerName(),
                    'provider_status' => 'uncertain_timeout_or_error',
                ],
            );

            return [
                'outcome' => ElectricityProviderInterface::OUTCOME_PENDING,
                'order' => $pendingOrder,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'Electricity payment submitted and is pending DisCo confirmation. Do not retry with a new reference until resolved.',
            ];
        } catch (Throwable $e) {
            Log::error('Unexpected error during electricity vending; marking pending reconciliation.', [
                'reference' => $order->reference,
                'provider' => $this->electricityProvider->providerName(),
                'exception' => $e::class,
            ]);

            $pendingOrder = $this->walletLedgerService->markElectricityOrderUncertain(
                orderReference: $order->reference,
                reason: 'Uncertain provider communication error.',
                sanitizedMetadata: [
                    'provider' => $this->electricityProvider->providerName(),
                    'provider_status' => 'uncertain_exception',
                ],
            );

            return [
                'outcome' => ElectricityProviderInterface::OUTCOME_PENDING,
                'order' => $pendingOrder,
                'wallet' => $wallet->fresh(),
                'refunded' => false,
                'reversal_reference' => null,
                'message' => 'Electricity payment is pending confirmation due to a temporary communication issue.',
            ];
        }

        return $this->applyProviderOutcome($order->reference, $rawResponse);
    }

    private function generateUniqueOrderReference(): string
    {
        $dateStamp = now()->format('Ymd');

        do {
            $candidate = sprintf('SWP-ELC-%s-%s', $dateStamp, strtoupper(Str::random(10)));
        } while (
            DB::table('electricity_orders')->where('reference', $candidate)->exists()
            || DB::table('wallet_transactions')->where('reference', $candidate)->exists()
        );

        return $candidate;
    }

    private function enqueueCustomerReceiptSafely(ElectricityOrder $order, string $statusLabel, Wallet $wallet): void
    {
        try {
            $user = User::query()->find($order->user_id);
            if ($user === null || $user->email_verified_at === null || trim((string) $user->email) === '') {
                return;
            }
            app(\App\Services\Notifications\NotificationOutboxService::class)->enqueueTransactionNotification(
                user: $user,
                orderReference: (string) $order->reference,
                serviceLabel: strtoupper((string) $order->disco_code) . ' Electricity',
                totalChargedKobo: (int) $order->total_charged_kobo,
                status: $statusLabel,
                channel: \App\Models\NotificationOutbox::CHANNEL_EMAIL,
                recipient: (string) $order->meter_number,
                balanceAfterKobo: (int) $wallet->available_balance_kobo,
                planDetail: ucfirst((string) $order->meter_type),
            );
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('Failed to enqueue electricity customer receipt email.', [
                'reference' => $order->reference,
                'error' => $e->getMessage(),
            ]);
        }
    }
}
