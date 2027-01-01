<?php

namespace App\Console\Commands;

use App\Services\Vtu\AmigoCatalogueSyncService;
use Illuminate\Console\Command;

class SyncAmigoCatalogue extends Command
{
    protected $signature = 'danmusa:sync-amigo-catalogue';

    protected $description = 'Synchronise Amigo data plans into vtu_products without altering existing selling prices';

    public function handle(AmigoCatalogueSyncService $syncService): int
    {
        $this->info('Synchronising Amigo data plans catalogue...');

        try {
            $summary = $syncService->syncAllNetworks();
        } catch (\Throwable $e) {
            $this->error('Amigo catalogue sync failed: ' . $e->getMessage());

            return self::FAILURE;
        }

        foreach ($summary['networks'] as $network => $stats) {
            $this->line(sprintf(
                '  %s: retrieved=%d, created=%d, updated=%d',
                $network,
                $stats['retrieved'],
                $stats['created'],
                $stats['updated'],
            ));
        }

        $totals = $summary['totals'];
        $this->info(sprintf(
            'Amigo sync complete (%s): retrieved=%d, created=%d, updated=%d.',
            $summary['environment'],
            $totals['retrieved'],
            $totals['created'],
            $totals['updated'],
        ));

        return self::SUCCESS;
    }
}
