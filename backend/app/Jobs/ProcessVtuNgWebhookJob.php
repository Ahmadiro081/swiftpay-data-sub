<?php

namespace App\Jobs;

use App\Models\VtuNgWebhookEvent;
use App\Services\Vtu\VtuNgWebhookService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Throwable;

/**
 * Asynchronous handler for signature-verified, deduplicated VTU.ng webhook events.
 * Stores no raw secrets, headers, or signatures.
 */
class ProcessVtuNgWebhookJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * @var list<int>
     */
    public array $backoff = [10, 30, 60];

    public function __construct(
        public readonly string $event,
        public readonly string $mappedOutcome,
        public readonly string $idempotencyKey,
        public readonly ?string $providerReference,
        public readonly string $message,
        public readonly ?string $webhookEventId = null,
    ) {}

    public function handle(VtuNgWebhookService $webhookService): void
    {
        $webhookService->processTransactionEvent(
            event: $this->event,
            mappedOutcome: $this->mappedOutcome,
            idempotencyKey: $this->idempotencyKey,
            providerReference: $this->providerReference,
            message: $this->message,
            webhookEventId: $this->webhookEventId,
        );
    }

    public function failed(Throwable $exception): void
    {
        Log::error('VTU.ng webhook queued job failed.', [
            'event' => $this->event,
            'webhook_event_id' => $this->webhookEventId,
            'exception' => $exception::class,
        ]);

        if ($this->webhookEventId !== null && Schema::hasTable('vtu_ng_webhook_events')) {
            VtuNgWebhookEvent::query()
                ->where('id', $this->webhookEventId)
                ->update([
                    'status' => VtuNgWebhookEvent::STATUS_FAILED,
                    'note' => mb_substr('Queued job failed: ' . $exception::class, 0, 255),
                    'processed_at' => now(),
                ]);
        }
    }
}
