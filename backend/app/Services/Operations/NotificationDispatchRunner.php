<?php

namespace App\Services\Operations;

use App\Services\Notifications\NotificationOutboxService;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Throwable;

class NotificationDispatchRunner
{
    public const OPERATION_NAME = 'notification-dispatch';

    public function __construct(
        private readonly NotificationOutboxService $outboxService,
        private readonly OperationalLockManager $lockManager,
    ) {}

    /**
     * Dispatch due pending and retryable notifications under a non-overlapping execution lock.
     * Failures are isolated and never affect financial transactions.
     *
     * @return array<string, mixed>
     */
    public function run(?int $batchSize = null): array
    {
        if (! Schema::hasTable('notification_outbox')) {
            return [
                'acquired' => true,
                'status' => 'skipped_table_missing',
                'processed' => 0,
                'sent' => 0,
                'retryable' => 0,
                'failed' => 0,
            ];
        }

        $limit = max(1, min(500, (int) ($batchSize ?? config('operations.notifications.batch_size', 50))));
        $lockTtl = max(30, (int) config('operations.notifications.lock_ttl_seconds', 120));

        $locked = $this->lockManager->runWithLock(self::OPERATION_NAME, $lockTtl, function () use ($limit): array {
            try {
                $counts = $this->outboxService->dispatchDue($limit);

                $summary = [
                    'status' => 'completed',
                    'batch_limit' => $limit,
                    'processed' => $counts['processed'],
                    'sent' => $counts['sent'],
                    'retryable' => $counts['retryable'],
                    'failed' => $counts['failed'],
                ];

                // Log sanitized operational metrics only — never recipient PII, message bodies, or OTPs.
                Log::info('Scheduled notification outbox dispatch completed.', $summary);
                $this->lockManager->recordLastRun(self::OPERATION_NAME, $summary);

                return $summary;
            } catch (Throwable $e) {
                Log::error('Notification outbox batch dispatch encountered an error.', [
                    'operation' => self::OPERATION_NAME,
                    'exception' => $e::class,
                ]);

                $failure = [
                    'status' => 'error',
                    'batch_limit' => $limit,
                    'processed' => 0,
                    'sent' => 0,
                    'retryable' => 0,
                    'failed' => 0,
                ];
                $this->lockManager->recordLastRun(self::OPERATION_NAME, $failure);

                return $failure;
            }
        });

        if (! $locked['acquired']) {
            return [
                'acquired' => false,
                'status' => 'skipped_locked',
                'processed' => 0,
                'sent' => 0,
                'retryable' => 0,
                'failed' => 0,
            ];
        }

        return array_merge(['acquired' => true], $locked['result']);
    }
}
