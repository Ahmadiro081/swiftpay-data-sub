<?php

namespace App\Services\Operations;

use App\Models\CableTvOrder;
use App\Models\Deposit;
use App\Models\EducationPinOrder;
use App\Models\ElectricityOrder;
use App\Models\IdempotencyKey;
use App\Models\NotificationOutbox;
use App\Models\OtpChallenge;
use App\Models\Payment;
use App\Models\VtuOrder;
use Illuminate\Support\Facades\Schema;

class OperationalMonitoringService
{
    public function __construct(
        private readonly OperationalLockManager $lockManager,
    ) {}

    /**
     * Return a strictly privacy-safe operational metrics snapshot.
     * Contains aggregate counts and sanitized run summaries ONLY — zero PII, OTPs, PINs, or secrets.
     *
     * @return array<string, mixed>
     */
    public function snapshot(): array
    {
        return [
            'generated_at' => now()->toIso8601String(),
            'pending_transactions' => $this->pendingTransactionsSummary(),
            'notifications' => $this->notificationsSummary(),
            'maintenance_backlog' => $this->maintenanceBacklogSummary(),
            'last_runs' => [
                'reconciliation' => $this->lockManager->getLastRun(FinancialReconciliationService::OPERATION_NAME),
                'notification_dispatch' => $this->lockManager->getLastRun(NotificationDispatchRunner::OPERATION_NAME),
                'maintenance' => $this->lockManager->getLastRun(MaintenanceService::OPERATION_NAME),
            ],
        ];
    }

    /**
     * @return array<string, int>
     */
    private function pendingTransactionsSummary(): array
    {
        $paystackPending = (Schema::hasTable('payments') && Schema::hasTable('deposits'))
            ? Payment::query()
                ->where('gateway', Payment::GATEWAY_PAYSTACK)
                ->whereIn('status', [Payment::STATUS_INITIALIZED, Payment::STATUS_PENDING])
                ->whereHas('deposit', fn ($q) => $q->where('status', Deposit::STATUS_PENDING))
                ->count()
            : 0;

        $vtuPending = 0;
        $vtuReconcile = 0;
        if (Schema::hasTable('vtu_orders')) {
            $vtuOrders = VtuOrder::query()->where('status', VtuOrder::STATUS_PENDING)->get(['metadata']);
            $vtuPending = $vtuOrders->count();
            $vtuReconcile = $vtuOrders->filter(
                fn (VtuOrder $o): bool => (bool) (($o->metadata ?? [])['reconciliation_required'] ?? false)
            )->count();
        }

        $electricityPending = Schema::hasTable('electricity_orders')
            ? ElectricityOrder::query()->where('status', ElectricityOrder::STATUS_PENDING)->count()
            : 0;
        $electricityReconcile = Schema::hasTable('electricity_orders')
            ? ElectricityOrder::query()
                ->where('status', ElectricityOrder::STATUS_PENDING)
                ->where('reconciliation_required', true)
                ->count()
            : 0;

        $cableTvPending = Schema::hasTable('cable_tv_orders')
            ? CableTvOrder::query()->where('status', CableTvOrder::STATUS_PENDING)->count()
            : 0;
        $cableTvReconcile = Schema::hasTable('cable_tv_orders')
            ? CableTvOrder::query()
                ->where('status', CableTvOrder::STATUS_PENDING)
                ->where('reconciliation_required', true)
                ->count()
            : 0;

        $educationPending = Schema::hasTable('education_pin_orders')
            ? EducationPinOrder::query()->where('status', EducationPinOrder::STATUS_PENDING)->count()
            : 0;
        $educationReconcile = Schema::hasTable('education_pin_orders')
            ? EducationPinOrder::query()
                ->where('status', EducationPinOrder::STATUS_PENDING)
                ->where('reconciliation_required', true)
                ->count()
            : 0;

        return [
            'paystack_pending_deposits' => $paystackPending,
            'vtu_pending_total' => $vtuPending,
            'vtu_reconciliation_required' => $vtuReconcile,
            'electricity_pending_total' => $electricityPending,
            'electricity_reconciliation_required' => $electricityReconcile,
            'cable_tv_pending_total' => $cableTvPending,
            'cable_tv_reconciliation_required' => $cableTvReconcile,
            'education_pin_pending_total' => $educationPending,
            'education_pin_reconciliation_required' => $educationReconcile,
            'total_pending' => $paystackPending + $vtuPending + $electricityPending + $cableTvPending + $educationPending,
            'total_reconciliation_required' => $vtuReconcile + $electricityReconcile + $cableTvReconcile + $educationReconcile,
        ];
    }

    /**
     * @return array<string, int>
     */
    private function notificationsSummary(): array
    {
        if (! Schema::hasTable('notification_outbox')) {
            return [
                'pending' => 0,
                'processing' => 0,
                'retryable' => 0,
                'awaiting_delivery' => 0,
                'sent' => 0,
                'failed' => 0,
            ];
        }

        $pending = NotificationOutbox::query()->where('status', NotificationOutbox::STATUS_PENDING)->count();
        $processing = NotificationOutbox::query()->where('status', NotificationOutbox::STATUS_PROCESSING)->count();
        $retryable = NotificationOutbox::query()->where('status', NotificationOutbox::STATUS_RETRYABLE)->count();
        $sent = NotificationOutbox::query()->where('status', NotificationOutbox::STATUS_SENT)->count();
        $failed = NotificationOutbox::query()->where('status', NotificationOutbox::STATUS_FAILED)->count();

        $awaitingDelivery = NotificationOutbox::query()
            ->whereIn('status', [NotificationOutbox::STATUS_PENDING, NotificationOutbox::STATUS_RETRYABLE])
            ->where(function ($q): void {
                $q->whereNull('next_attempt_at')->orWhere('next_attempt_at', '<=', now());
            })
            ->count();

        return [
            'pending' => $pending,
            'processing' => $processing,
            'retryable' => $retryable,
            'awaiting_delivery' => $awaitingDelivery,
            'sent' => $sent,
            'failed' => $failed,
        ];
    }

    /**
     * @return array<string, int>
     */
    private function maintenanceBacklogSummary(): array
    {
        $otpRetentionHours = max(0, (int) config('operations.maintenance.otp_expired_retention_hours', 24));
        $sentRetentionDays = max(1, (int) config('operations.maintenance.notification_sent_retention_days', 30));
        $failedRetentionDays = max(1, (int) config('operations.maintenance.notification_failed_retention_days', 90));
        $staleIdemMinutes = max(5, (int) config('operations.maintenance.stale_idempotency_reservation_minutes', 60));

        $expiredOtps = Schema::hasTable('otp_challenges')
            ? OtpChallenge::query()
                ->where('expires_at', '<=', now()->subHours($otpRetentionHours))
                ->where('resend_available_at', '<=', now())
                ->count()
            : 0;

        $agedSentNotifications = Schema::hasTable('notification_outbox')
            ? NotificationOutbox::query()
                ->where('status', NotificationOutbox::STATUS_SENT)
                ->whereRaw('COALESCE(sent_at, updated_at) <= ?', [now()->subDays($sentRetentionDays)->toDateTimeString()])
                ->count()
            : 0;

        $agedFailedNotifications = Schema::hasTable('notification_outbox')
            ? NotificationOutbox::query()
                ->where('status', NotificationOutbox::STATUS_FAILED)
                ->whereRaw('COALESCE(failed_at, updated_at) <= ?', [now()->subDays($failedRetentionDays)->toDateTimeString()])
                ->count()
            : 0;

        $staleIdempotency = Schema::hasTable('idempotency_keys')
            ? IdempotencyKey::query()
                ->whereNull('response_status')
                ->where('created_at', '<=', now()->subMinutes($staleIdemMinutes))
                ->count()
            : 0;

        $completedIdempotency = Schema::hasTable('idempotency_keys')
            ? IdempotencyKey::query()
                ->whereNotNull('response_status')
                ->count()
            : 0;

        return [
            'expired_otp_challenges_eligible' => $expiredOtps,
            'aged_terminal_notifications_eligible' => $agedSentNotifications + $agedFailedNotifications,
            'stale_idempotency_reservations_eligible' => $staleIdempotency,
            'completed_idempotency_records_preserved' => $completedIdempotency,
        ];
    }
}
