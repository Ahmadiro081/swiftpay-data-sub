<?php

namespace App\Console\Commands;

use App\Services\Operations\OperationalMonitoringService;
use Illuminate\Console\Command;

class OperationalStatusCommand extends Command
{
    protected $signature = 'danmusa:ops:status
                            {--json : Output privacy-safe operational snapshot as JSON}';

    protected $description = 'Display a privacy-safe operational monitoring summary of pending transactions, notifications, and maintenance.';

    public function handle(OperationalMonitoringService $monitoringService): int
    {
        $snapshot = $monitoringService->snapshot();

        if ((bool) $this->option('json')) {
            $this->line((string) json_encode($snapshot, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));

            return self::SUCCESS;
        }

        $pending = $snapshot['pending_transactions'];
        $notifications = $snapshot['notifications'];
        $backlog = $snapshot['maintenance_backlog'];

        $this->info('SWIFTPAY DATA SUB — Operational Status (' . $snapshot['generated_at'] . ')');
        $this->line(sprintf(
            'Pending Transactions: total=%d reconciliation_required=%d (paystack=%d, vtu=%d/%d, electricity=%d/%d, cable_tv=%d/%d, education_pin=%d/%d)',
            $pending['total_pending'],
            $pending['total_reconciliation_required'],
            $pending['paystack_pending_deposits'],
            $pending['vtu_reconciliation_required'],
            $pending['vtu_pending_total'],
            $pending['electricity_reconciliation_required'],
            $pending['electricity_pending_total'],
            $pending['cable_tv_reconciliation_required'],
            $pending['cable_tv_pending_total'],
            $pending['education_pin_reconciliation_required'],
            $pending['education_pin_pending_total'],
        ));
        $this->line(sprintf(
            'Notifications Outbox: awaiting_delivery=%d pending=%d processing=%d retryable=%d sent=%d failed=%d',
            $notifications['awaiting_delivery'],
            $notifications['pending'],
            $notifications['processing'],
            $notifications['retryable'],
            $notifications['sent'],
            $notifications['failed'],
        ));
        $this->line(sprintf(
            'Maintenance Backlog: expired_otps=%d aged_terminal_notifications=%d stale_idempotency=%d preserved_completed_idempotency=%d',
            $backlog['expired_otp_challenges_eligible'],
            $backlog['aged_terminal_notifications_eligible'],
            $backlog['stale_idempotency_reservations_eligible'],
            $backlog['completed_idempotency_records_preserved'],
        ));

        return self::SUCCESS;
    }
}
