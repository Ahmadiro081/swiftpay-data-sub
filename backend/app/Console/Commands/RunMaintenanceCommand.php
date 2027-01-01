<?php

namespace App\Console\Commands;

use App\Services\Operations\MaintenanceService;
use Illuminate\Console\Command;

class RunMaintenanceCommand extends Command
{
    protected $signature = 'danmusa:maintenance:run
                            {--batch= : Maximum rows to clean per maintenance category}';

    protected $description = 'Run non-destructive scheduled maintenance (expired OTPs, aged terminal notifications, stale idempotency reservations).';

    public function handle(MaintenanceService $maintenanceService): int
    {
        if (! config('operations.maintenance.enabled', true)) {
            $this->info('Scheduled maintenance is disabled by configuration.');

            return self::SUCCESS;
        }

        $batchOption = $this->option('batch');
        $batch = $batchOption !== null && is_numeric($batchOption) ? (int) $batchOption : null;

        $summary = $maintenanceService->runAll($batch);

        if (! ($summary['acquired'] ?? false)) {
            $this->warn('Skipped maintenance: another execution holds the operational lock.');

            return self::SUCCESS;
        }

        $this->info(sprintf(
            'Maintenance completed: expired_otps=%d sent_notifications=%d failed_notifications=%d stale_idempotency=%d',
            $summary['expired_otp_challenges_deleted'],
            $summary['sent_notifications_pruned'],
            $summary['failed_notifications_pruned'],
            $summary['stale_idempotency_reservations_deleted'],
        ));

        return self::SUCCESS;
    }
}
