<?php

namespace App\Services\Vtu;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\WalletSettlementException;
use App\Models\VtuNgWebhookEvent;
use App\Models\VtuOrder;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use InvalidArgumentException;

class VtuNgWebhookService
{
    public const SIGNATURE_HEADER = 'X-VTU-Signature-256';
    public const EVENT_HEADER = 'X-VTU-Event';
    public const DELIVERY_HEADER = 'X-VTU-Delivery';

    public const EVENT_PING = 'ping';
    public const EVENT_COMPLETED = 'transaction.completed';
    public const EVENT_FAILED = 'transaction.failed';
    public const EVENT_CANCELLED = 'transaction.cancelled';
    public const EVENT_REFUNDED = 'transaction.refunded';

    /**
     * @var array<string, string>
     */
    public const TRANSACTION_EVENT_OUTCOMES = [
        self::EVENT_COMPLETED => VtuProviderInterface::OUTCOME_SUCCESS,
        self::EVENT_FAILED => VtuProviderInterface::OUTCOME_FAILED,
        self::EVENT_CANCELLED => VtuProviderInterface::OUTCOME_FAILED,
        self::EVENT_REFUNDED => VtuProviderInterface::OUTCOME_FAILED,
    ];

    public function __construct(
        private readonly VtuPurchaseService $vtuPurchaseService,
        private readonly VtuProviderResponseNormalizer $normalizer,
    ) {}

    /**
     * Verify VTU.ng HMAC-SHA256 signature against the exact raw request body.
     * Requires the exact documented `sha256=<64-hex>` format and fails closed if secret is missing.
     */
    public function isValidSignature(string $rawPayload, ?string $signatureHeader): bool
    {
        $secret = trim((string) config('services.vtu_ng.webhook_secret', ''));
        if ($secret === '' || $signatureHeader === null) {
            return false;
        }

        $received = trim($signatureHeader);
        if (preg_match('/^sha256=[0-9a-f]{64}$/', $received) !== 1) {
            return false;
        }

        $expected = 'sha256=' . hash_hmac('sha256', $rawPayload, $secret);

        return hash_equals($expected, $received);
    }

    /**
     * Validate and extract normalized fields from an already signature-verified VTU.ng webhook payload.
     *
     * @param  array<string, mixed>  $payload
     * @return array{
     *     kind: 'ping'|'transaction'|'unsupported',
     *     event: string,
     *     mapped_outcome: ?string,
     *     idempotency_key: ?string,
     *     provider_reference: ?string,
     *     message: string
     * }
     */
    public function parseVerifiedPayload(array $payload, ?string $headerEvent = null): array
    {
        $rawEvent = $payload['event'] ?? $headerEvent ?? '';
        if (! is_string($rawEvent) || trim($rawEvent) === '') {
            throw new InvalidArgumentException('Webhook payload is missing event name.');
        }

        $event = strtolower(trim($rawEvent));

        if ($event === self::EVENT_PING) {
            return [
                'kind' => 'ping',
                'event' => $event,
                'mapped_outcome' => null,
                'idempotency_key' => null,
                'provider_reference' => null,
                'message' => 'Pong.',
            ];
        }

        if (! isset(self::TRANSACTION_EVENT_OUTCOMES[$event])) {
            return [
                'kind' => 'unsupported',
                'event' => $event,
                'mapped_outcome' => null,
                'idempotency_key' => null,
                'provider_reference' => null,
                'message' => 'Webhook event ignored.',
            ];
        }

        $data = $payload['data'] ?? null;
        if (! is_array($data)) {
            throw new InvalidArgumentException('Transaction webhook payload is missing data object.');
        }

        // Locate orders strictly via data.idempotency_key; never substitute data.reference.
        $rawIdempotencyKey = $data['idempotency_key'] ?? null;
        if (! is_string($rawIdempotencyKey) || trim($rawIdempotencyKey) === '') {
            throw new InvalidArgumentException('Transaction webhook payload is missing data.idempotency_key.');
        }

        $idempotencyKey = trim($rawIdempotencyKey);
        if (preg_match('/^[\x21-\x7E]{1,128}$/', $idempotencyKey) !== 1) {
            throw new InvalidArgumentException('Transaction webhook data.idempotency_key is malformed.');
        }

        $providerReference = isset($data['reference']) && is_string($data['reference']) && trim($data['reference']) !== ''
            ? trim($data['reference'])
            : null;

        $mappedOutcome = self::TRANSACTION_EVENT_OUTCOMES[$event];
        $rawMessage = is_string($data['message'] ?? null)
            ? $data['message']
            : (is_string($payload['message'] ?? null) ? $payload['message'] : null);

        $safeMessage = $this->sanitizeEventMessage(
            $rawMessage,
            $mappedOutcome === VtuProviderInterface::OUTCOME_SUCCESS
                ? 'VTU.ng webhook confirmed transaction completion.'
                : "VTU.ng webhook reported {$event}.",
        );

        return [
            'kind' => 'transaction',
            'event' => $event,
            'mapped_outcome' => $mappedOutcome,
            'idempotency_key' => $idempotencyKey,
            'provider_reference' => $providerReference,
            'message' => $safeMessage,
        ];
    }

    /**
     * Atomically record a verified webhook event for durable deduplication before processing/queuing.
     *
     * @return array{duplicate: bool, webhook_event: ?VtuNgWebhookEvent}
     */
    public function registerWebhookEvent(
        string $event,
        string $idempotencyKey,
        ?string $providerReference,
        ?string $deliveryId = null,
    ): array {
        if (! Schema::hasTable('vtu_ng_webhook_events')) {
            return ['duplicate' => false, 'webhook_event' => null];
        }

        $cleanDeliveryId = $deliveryId !== null && trim($deliveryId) !== ''
            ? substr(trim($deliveryId), 0, 128)
            : null;

        $eventHash = hash('sha256', implode('|', [
            $event,
            $idempotencyKey,
            $providerReference ?? '',
        ]));

        $existing = VtuNgWebhookEvent::query()
            ->where('event_hash', $eventHash)
            ->when($cleanDeliveryId !== null, fn ($q) => $q->orWhere('delivery_id', $cleanDeliveryId))
            ->first();

        if ($existing !== null) {
            // Allow safe recovery if a previous queued attempt permanently failed.
            if ($existing->status === VtuNgWebhookEvent::STATUS_FAILED) {
                $existing->status = VtuNgWebhookEvent::STATUS_RECEIVED;
                $existing->note = 'Re-queued after prior failed processing attempt.';
                $existing->save();

                return ['duplicate' => false, 'webhook_event' => $existing];
            }

            return ['duplicate' => true, 'webhook_event' => $existing];
        }

        try {
            $record = VtuNgWebhookEvent::create([
                'event_hash' => $eventHash,
                'delivery_id' => $cleanDeliveryId,
                'event' => substr($event, 0, 64),
                'provider_idempotency_key' => $idempotencyKey,
                'provider_reference' => $providerReference !== null ? substr($providerReference, 0, 128) : null,
                'status' => VtuNgWebhookEvent::STATUS_RECEIVED,
            ]);

            return ['duplicate' => false, 'webhook_event' => $record];
        } catch (QueryException) {
            $raced = VtuNgWebhookEvent::query()
                ->where('event_hash', $eventHash)
                ->when($cleanDeliveryId !== null, fn ($q) => $q->orWhere('delivery_id', $cleanDeliveryId))
                ->first();

            if ($raced !== null) {
                return ['duplicate' => true, 'webhook_event' => $raced];
            }

            return ['duplicate' => false, 'webhook_event' => null];
        }
    }

    /**
     * Apply a verified, deduplicated VTU.ng transaction event safely using VtuPurchaseService.
     *
     * @return array{
     *     processed: bool,
     *     already_finalized: bool,
     *     status: string,
     *     reason: ?string,
     *     order_reference: ?string
     * }
     */
    public function processTransactionEvent(
        string $event,
        string $mappedOutcome,
        string $idempotencyKey,
        ?string $providerReference,
        string $message,
        ?string $webhookEventId = null,
    ): array {
        $webhookRecord = $webhookEventId !== null && Schema::hasTable('vtu_ng_webhook_events')
            ? VtuNgWebhookEvent::query()->find($webhookEventId)
            : null;

        // Locate original VtuOrder strictly by persisted metadata.provider_idempotency_key.
        $order = VtuOrder::query()
            ->where('metadata->provider_idempotency_key', $idempotencyKey)
            ->first();

        if ($order === null) {
            $this->finalizeWebhookRecord(
                $webhookRecord,
                VtuNgWebhookEvent::STATUS_UNMATCHED,
                null,
                'No matching VTU order for provider_idempotency_key.',
            );

            Log::warning('VTU.ng webhook received for unknown provider_idempotency_key.', [
                'event' => $event,
            ]);

            return [
                'processed' => false,
                'already_finalized' => false,
                'status' => 'unmatched',
                'reason' => 'order_not_found',
                'order_reference' => null,
            ];
        }

        // Verify that the matched order belongs to the vtu_ng provider.
        $orderProvider = strtolower(trim((string) (($order->metadata ?? [])['provider'] ?? '')));
        if ($orderProvider !== 'vtu_ng') {
            $this->finalizeWebhookRecord(
                $webhookRecord,
                VtuNgWebhookEvent::STATUS_FAILED,
                null,
                'Order provider mismatch.',
                $order->id,
            );

            Log::warning('VTU.ng webhook rejected due to order provider mismatch.', [
                'event' => $event,
                'order_reference' => $order->reference,
            ]);

            return [
                'processed' => false,
                'already_finalized' => false,
                'status' => 'rejected',
                'reason' => 'provider_mismatch',
                'order_reference' => $order->reference,
            ];
        }

        try {
            $result = $this->vtuPurchaseService->applyProviderOutcome($order->reference, [
                'status' => $mappedOutcome,
                'provider_reference' => $providerReference,
                'message' => $message,
            ]);

            $this->finalizeWebhookRecord(
                $webhookRecord,
                VtuNgWebhookEvent::STATUS_PROCESSED,
                $result['outcome'],
                'Applied via VtuPurchaseService.',
                $order->id,
            );

            return [
                'processed' => true,
                'already_finalized' => $order->status !== VtuOrder::STATUS_PENDING,
                'status' => 'processed',
                'reason' => null,
                'order_reference' => $order->reference,
            ];
        } catch (WalletSettlementException $e) {
            // Out-of-order / stale webhook events against already finalized orders must NEVER alter ledger or refund.
            if (in_array($e->reasonCode, ['order_already_successful', 'order_already_reversed'], true)) {
                $this->finalizeWebhookRecord(
                    $webhookRecord,
                    VtuNgWebhookEvent::STATUS_IGNORED_STALE,
                    $order->status,
                    $e->reasonCode,
                    $order->id,
                );

                Log::info('Ignored stale or out-of-order VTU.ng webhook event.', [
                    'event' => $event,
                    'order_reference' => $order->reference,
                    'reason' => $e->reasonCode,
                ]);

                return [
                    'processed' => false,
                    'already_finalized' => true,
                    'status' => 'ignored_stale',
                    'reason' => $e->reasonCode,
                    'order_reference' => $order->reference,
                ];
            }

            $this->finalizeWebhookRecord(
                $webhookRecord,
                VtuNgWebhookEvent::STATUS_FAILED,
                null,
                $e->reasonCode,
                $order->id,
            );

            throw $e;
        }
    }

    private function finalizeWebhookRecord(
        ?VtuNgWebhookEvent $record,
        string $status,
        ?string $outcome,
        string $note,
        ?string $orderId = null,
    ): void {
        if ($record === null) {
            return;
        }

        $record->status = $status;
        $record->outcome = $outcome;
        $record->note = mb_substr($note, 0, 255);
        if ($orderId !== null) {
            $record->vtu_order_id = $orderId;
        }
        $record->processed_at = now();
        $record->save();
    }

    private function sanitizeEventMessage(?string $message, string $fallback): string
    {
        if ($message === null || trim($message) === '') {
            return $fallback;
        }

        $clean = $this->normalizer->sanitizeMetadata(['message' => $message])['message'] ?? $fallback;

        return is_string($clean) && trim($clean) !== '' ? $clean : $fallback;
    }
}
