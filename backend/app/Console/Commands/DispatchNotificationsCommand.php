<?php

namespace App\Console\Commands;

use App\Services\Operations\NotificationDispatchRunner;
use Illuminate\Console\Command;

class DispatchNotificationsCommand extends Command
{
    protected $signature = 'danmusa:notifications:dispatch
                            {--limit= : Maximum number of due outbox notifications to process}';

    protected $description = 'Dispatch due pending and retryable SMS/email notifications from the outbox.';

    public function handle(NotificationDispatchRunner $runner): int
    {
        if (! config('operations.notifications.enabled', true)) {
            $this->info('Notification outbox processing is disabled by configuration.');

            return self::SUCCESS;
        }

        $limitOption = $this->option('limit');
        $limit = $limitOption !== null && is_numeric($limitOption) ? (int) $limitOption : null;

        $summary = $runner->run($limit);

        if (! ($summary['acquired'] ?? false)) {
            $this->warn('Skipped notification dispatch: another execution holds the operational lock.');

            return self::SUCCESS;
        }

        $this->info(sprintf(
            'Notification dispatch [%s]: processed=%d sent=%d retryable=%d failed=%d',
            $summary['status'],
            $summary['processed'],
            $summary['sent'],
            $summary['retryable'],
            $summary['failed'],
        ));

        return $summary['status'] === 'error' ? self::FAILURE : self::SUCCESS;
    }
}
