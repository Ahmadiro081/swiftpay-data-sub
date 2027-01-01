<?php

namespace App\Console\Commands;

use App\Services\Operations\FinancialReconciliationService;
use Illuminate\Console\Command;

class ReconcilePendingTransactionsCommand extends Command
{
    protected $signature = 'danmusa:reconcile
                            {--batch= : Maximum eligible pending records per domain}
                            {--domain=* : Limit reconciliation to specific domain(s): paystack, vtu, electricity, cable_tv, education_pin}';

    protected $description = 'Reconcile eligible pending Paystack deposits and VTU/Electricity/Cable TV/Education PIN orders.';

    public function handle(FinancialReconciliationService $reconciliationService): int
    {
        if (! config('operations.reconciliation.enabled', true)) {
            $this->info('Financial reconciliation is disabled by configuration.');

            return self::SUCCESS;
        }

        $batchOption = $this->option('batch');
        $batch = $batchOption !== null && is_numeric($batchOption) ? (int) $batchOption : null;

        /** @var array<int, string> $rawDomains */
        $rawDomains = (array) $this->option('domain');
        $domains = [];
        foreach ($rawDomains as $entry) {
            foreach (explode(',', (string) $entry) as $part) {
                $trimmed = trim($part);
                if ($trimmed !== '') {
                    $domains[] = $trimmed;
                }
            }
        }

        $summary = $reconciliationService->reconcileAll(
            batchSize: $batch,
            domains: $domains !== [] ? $domains : null,
        );

        if (! ($summary['acquired'] ?? false)) {
            $this->warn('Skipped financial reconciliation: another execution holds the operational lock.');

            return self::SUCCESS;
        }

        $totals = $summary['totals'];
        $this->info(sprintf(
            'Reconciliation completed: scanned=%d settled=%d refunded=%d still_pending=%d errors=%d',
            $totals['scanned'],
            $totals['settled'],
            $totals['refunded'],
            $totals['still_pending'],
            $totals['errors'],
        ));

        foreach ($summary['domains'] as $domain => $stats) {
            $this->line(sprintf(
                '  - %-14s [%s] scanned=%d settled=%d refunded=%d still_pending=%d errors=%d',
                $domain,
                $stats['status'],
                $stats['scanned'],
                $stats['settled'],
                $stats['refunded'],
                $stats['still_pending'],
                $stats['errors'],
            ));
        }

        return self::SUCCESS;
    }
}
