<?php

namespace App\Services\Operations;

use App\Models\IdempotencyKey;
use App\Models\NotificationOutbox;
use App\Models\OtpChallenge;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;

class MaintenanceService
{
    public const OPERATION_NAME = 'system-maintenance';

    public function __construct(
        private readonly OperationalLockManager $lockManager,
    ) {}

    /**
     * Execute safe, non-destructive maintenance tasks under a non-overlapping lock.
     *
     * Strictly guarantees:
     * - Never deletes wallet_transactions or completed financial records.
     * - Never deletes completed idempotency records (response_status IS NOT NULL).
     * - Never deletes pending, processing, or retryable notifications.
     * - Never deletes unexpired OTP challenges or active resend cooldowns.
     *
     * @return array<string, mixed>
     */
    public function runAll(?int $batchSize = null): array
    {
        $limit = max(1, min(5000, (int) ($batchSize ?? config('operations.maintenance.batch_size', 500))));
        $lockTtl = max(60, (int) config('operations.maintenance.lock_ttl_seconds', 300));

        $locked = $this->lockManager->runWithLock(self::OPERATION_NAME, $lockTtl, function () use ($limit): array {
            $expiredOtpDeleted = $this->cleanExpiredOtpChallenges($limit);
            $prunedNotifications = $this->pruneTerminalNotifications($limit);
            $staleIdempotencyDeleted = $this->cleanStaleIdempotencyReservations($limit);
            $performanceBucketsPruned = app(PerformanceMonitoringService::class)->pruneExpiredBuckets($limit);

            $summary = [
                'status' => 'completed',
                'batch_limit' => $limit,
                'expired_otp_challenges_deleted' => $expiredOtpDeleted,
                'sent_notifications_pruned' => $prunedNotifications['sent_deleted'],
                'failed_notifications_pruned' => $prunedNotifications['failed_deleted'],
                'stale_idempotency_reservations_deleted' => $staleIdempotencyDeleted,
                'performance_metric_buckets_pruned' => $performanceBucketsPruned,
            ];

            Log::info('Scheduled maintenance completed.', $summary);
            $this->lockManager->recordLastRun(self::OPERATION_NAME, $summary);

            return $summary;
        });

        if (! $locked['acquired']) {
            return [
                'acquired' => false,
                'status' => 'skipped_locked',
                'expired_otp_challenges_deleted' => 0,
                'sent_notifications_pruned' => 0,
                'failed_notifications_pruned' => 0,
                'stale_idempotency_reservations_deleted' => 0,
                'performance_metric_buckets_pruned' => 0,
            ];
        }

        return array_merge(['acquired' => true], $locked['result']);
    }

    /**
     * Delete expired OTP challenges past configured retention whose resend cooldown has also elapsed.
     */
    public function cleanExpiredOtpChallenges(int $batchSize): int
    {
        if (! Schema::hasTable('otp_challenges')) {
            return 0;
        }

        $retentionHours = max(0, (int) config('operations.maintenance.otp_expired_retention_hours', 24));
        $expiryCutoff = now()->subHours($retentionHours);
        $now = now();

        $ids = OtpChallenge::query()
            ->where('expires_at', '<=', $expiryCutoff)
            ->where('resend_available_at', '<=', $now)
            ->orderBy('expires_at')
            ->limit($batchSize)
            ->pluck('id');

        if ($ids->isEmpty()) {
            return 0;
        }

        return (int) OtpChallenge::query()
            ->whereIn('id', $ids)
            ->where('expires_at', '<=', $expiryCutoff)
            ->where('resend_available_at', '<=', $now)
            ->delete();
    }

    /**
     * Prune aged terminal notification outbox rows (sent / failed only).
     * Pending, processing, and retryable rows are never deleted.
     *
     * @return array{sent_deleted: int, failed_deleted: int}
     */
    public function pruneTerminalNotifications(int $batchSize): array
    {
        if (! Schema::hasTable('notification_outbox')) {
            return ['sent_deleted' => 0, 'failed_deleted' => 0];
        }

        $sentRetentionDays = max(1, (int) config('operations.maintenance.notification_sent_retention_days', 30));
        $failedRetentionDays = max(1, (int) config('operations.maintenance.notification_failed_retention_days', 90));

        $sentCutoff = now()->subDays($sentRetentionDays)->toDateTimeString();
        $failedCutoff = now()->subDays($failedRetentionDays)->toDateTimeString();

        $sentIds = NotificationOutbox::query()
            ->where('status', NotificationOutbox::STATUS_SENT)
            ->whereRaw('COALESCE(sent_at, updated_at) <= ?', [$sentCutoff])
            ->orderBy('created_at')
            ->limit($batchSize)
            ->pluck('id');

        $sentDeleted = $sentIds->isEmpty()
            ? 0
            : (int) NotificationOutbox::query()
                ->whereIn('id', $sentIds)
                ->where('status', NotificationOutbox::STATUS_SENT)
                ->delete();

        $failedIds = NotificationOutbox::query()
            ->where('status', NotificationOutbox::STATUS_FAILED)
            ->whereRaw('COALESCE(failed_at, updated_at) <= ?', [$failedCutoff])
            ->orderBy('created_at')
            ->limit($batchSize)
            ->pluck('id');

        $failedDeleted = $failedIds->isEmpty()
            ? 0
            : (int) NotificationOutbox::query()
                ->whereIn('id', $failedIds)
                ->where('status', NotificationOutbox::STATUS_FAILED)
                ->delete();

        return [
            'sent_deleted' => $sentDeleted,
            'failed_deleted' => $failedDeleted,
        ];
    }

    /**
     * Delete ONLY stale uncommitted idempotency reservations (response_status IS NULL).
     * Completed financial idempotency records (response_status IS NOT NULL) are strictly preserved.
     */
    public function cleanStaleIdempotencyReservations(int $batchSize): int
    {
        if (! Schema::hasTable('idempotency_keys')) {
            return 0;
        }

        $staleMinutes = max(5, (int) config('operations.maintenance.stale_idempotency_reservation_minutes', 60));
        $cutoff = now()->subMinutes($staleMinutes);

        $ids = IdempotencyKey::query()
            ->whereNull('response_status')
            ->where('created_at', '<=', $cutoff)
            ->orderBy('created_at')
            ->limit($batchSize)
            ->pluck('id');

        if ($ids->isEmpty()) {
            return 0;
        }

        // Double-guarded with whereNull('response_status') at delete time to prevent racing completed records.
        return (int) IdempotencyKey::query()
            ->whereIn('id', $ids)
            ->whereNull('response_status')
            ->delete();
    }
}
