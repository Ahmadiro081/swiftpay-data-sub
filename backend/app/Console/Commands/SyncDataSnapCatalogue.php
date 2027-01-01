<?php

namespace App\Console\Commands;

use App\Services\Vtu\DataSnapCatalogueSyncService;
use Illuminate\Console\Command;
use Throwable;

class SyncDataSnapCatalogue extends Command
{
    protected $signature = 'vtu:sync-datasnap-catalogue';

    protected $description = 'Synchronise DataSnap data plans into vtu_products (local development)';

    public function handle(DataSnapCatalogueSyncService $syncService): int
    {
        if (! (bool) config('services.datasnap.sync_enabled', false)) {
            $this->error('DataSnap catalogue synchronisation is disabled (DATASNAP_SYNC_ENABLED=false).');
            return self::FAILURE;
        }

        if (trim((string) config('services.datasnap.api_key')) === '') {
            $this->error('DATASNAP_API_KEY is not configured.');
            return self::FAILURE;
        }

        try {
            $summary = $syncService->syncAllNetworks();
        } catch (Throwable $exception) {
            $this->error('DataSnap catalogue sync failed: ' . $exception->getMessage());
            $this->warn('No catalogue changes have been made.');
            return self::FAILURE;
        }

        foreach ($summary['networks'] as $network => $stats) {
            $this->info(sprintf(
                '%s: %d plans retrieved (%d created, %d updated, %d duplicates skipped).',
                $network,
                $stats['retrieved'],
                $stats['created'],
                $stats['updated'],
                $stats['skipped_duplicates'],
            ));
        }

        $totals = $summary['totals'];
        $this->newLine();
        $this->info(sprintf(
            'DataSnap sync complete: %d retrieved, %d created, %d updated, %d duplicates skipped.',
            $totals['retrieved'],
            $totals['created'],
            $totals['updated'],
            $totals['skipped_duplicates'],
        ));

        return self::SUCCESS;
    }
}
