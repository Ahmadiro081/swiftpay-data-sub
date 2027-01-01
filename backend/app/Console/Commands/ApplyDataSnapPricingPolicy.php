<?php

namespace App\Console\Commands;

use App\Services\Vtu\DataSnapPricingPolicyService;
use Illuminate\Console\Command;

class ApplyDataSnapPricingPolicy extends Command
{
    protected $signature = 'vtu:apply-datasnap-pricing {--dry-run : Preview pricing without saving changes}';

    protected $description = 'Apply approved SwiftPay customer and reseller pricing policy to local DataSnap data plans';

    public function handle(DataSnapPricingPolicyService $policyService): int
    {
        if (app()->isProduction()) {
            $this->error('This command is disabled in production.');
            return self::FAILURE;
        }

        $dryRun = (bool) $this->option('dry-run');
        $result = $policyService->process(apply: ! $dryRun);

        $this->info(sprintf(
            'DataSnap pricing %s: %d total plans (%d valid, %d missing/invalid provider cost).',
            $dryRun ? 'PREVIEW' : 'APPLIED',
            $result['total_plans'],
            $result['valid_plans'],
            count($result['invalid_cost_plans']),
        ));

        foreach ($result['by_network'] as $network => $stats) {
            $this->line(sprintf(
                '  %s: %d plans | margin min ₦%s | max ₦%s | avg ₦%s',
                $network,
                $stats['count'],
                number_format($stats['min_margin_kobo'] / 100, 0),
                number_format($stats['max_margin_kobo'] / 100, 0),
                number_format($stats['avg_margin_kobo'] / 100, 0),
            ));
        }

        return self::SUCCESS;
    }
}
