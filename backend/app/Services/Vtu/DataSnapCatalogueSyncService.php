<?php

namespace App\Services\Vtu;

use App\Models\AuditLog;
use App\Models\VtuProduct;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Synchronises DataSnap data plans into `vtu_products` safely.
 *
 * - DANMUSA owns its internal `id` and `code`.
 * - DataSnap `planId` is stored in `provider_code` (`provider = 'datasnap'`).
 * - `vendorPrice` is stored as reference `provider_cost_kobo` only.
 * - Existing DANMUSA selling prices and `active` flags are never overwritten.
 * - Existing products are never auto-deactivated when plans are missing or requests fail.
 */
class DataSnapCatalogueSyncService
{
    /**
     * @var list<string>
     */
    private const NETWORKS = ['MTN', 'Airtel', 'Glo', '9mobile'];

    public function __construct(
        private readonly DataSnapProvider $provider,
    ) {}

    /**
     * @return array{
     *     networks: array<string, array{retrieved: int, created: int, updated: int, skipped_duplicates: int}>,
     *     totals: array{retrieved: int, created: int, updated: int, skipped_duplicates: int}
     * }
     */
    public function syncAllNetworks(): array
    {
        $catalogueByNetwork = [];

        foreach (self::NETWORKS as $network) {
            $rawPlans = $this->provider->fetchDataPlans($network);
            if ($rawPlans === []) {
                throw new \RuntimeException("No valid DataSnap plans returned for {$network}.");
            }

            $deduped = [];
            $skippedDuplicates = 0;

            foreach ($rawPlans as $plan) {
                $planId = trim((string) ($plan['variation_code'] ?? ''));
                $name = trim((string) ($plan['name'] ?? ''));
                $costKobo = (int) ($plan['amount_kobo'] ?? 0);

                if ($planId === '' || $name === '' || $costKobo <= 0) {
                    throw new \RuntimeException("Invalid DataSnap plan payload returned for {$network}.");
                }

                if (isset($deduped[$planId])) {
                    $skippedDuplicates++;
                    continue;
                }

                $deduped[$planId] = [
                    'plan_id' => $planId,
                    'legacy_plan_id' => trim((string) ($plan['legacy_plan_id'] ?? '')),
                    'name' => $name,
                    'type' => $plan['type'] ?? null,
                    'validity_days' => $plan['validity_days'] ?? null,
                    'cost_kobo' => $costKobo,
                ];
            }

            $catalogueByNetwork[$network] = [
                'plans' => array_values($deduped),
                'skipped_duplicates' => $skippedDuplicates,
            ];
        }

        $summary = [
            'networks' => [],
            'totals' => [
                'retrieved' => 0,
                'created' => 0,
                'updated' => 0,
                'skipped_duplicates' => 0,
            ],
        ];

        DB::transaction(function () use ($catalogueByNetwork, &$summary): void {
            // Preload existing DataSnap data products in one query to avoid N+1 round-trips inside the transaction.
            $allExisting = VtuProduct::query()
                ->where('provider', VtuProduct::PROVIDER_DATASNAP)
                ->where('service', VtuProduct::SERVICE_DATA)
                ->get();

            $existingByNetworkCode = $allExisting->keyBy(
                fn (VtuProduct $p): string => "{$p->network}:{$p->provider_code}"
            );

            // Pass 1: Match exact (network, id) first, then fall back to legacy (network, planId).
            $resolvedByNetwork = [];
            $matchedIds = [];
            $targetCodes = [];

            foreach ($catalogueByNetwork as $network => $bundle) {
                $items = [];
                foreach ($bundle['plans'] as $plan) {
                    $planId = $plan['plan_id'];
                    $targetCodes[$planId] = true;

                    /** @var VtuProduct|null $existing */
                    $existing = $existingByNetworkCode->get("{$network}:{$planId}");
                    if ($existing !== null && ! isset($matchedIds[$existing->id])) {
                        $matchedIds[$existing->id] = true;
                        $items[] = ['plan' => $plan, 'existing' => $existing];
                        continue;
                    }

                    $items[] = ['plan' => $plan, 'existing' => null];
                }
                $resolvedByNetwork[$network] = $items;
            }

            foreach ($resolvedByNetwork as $network => &$items) {
                foreach ($items as &$item) {
                    if ($item['existing'] !== null) {
                        continue;
                    }

                    $legacyPlanId = $item['plan']['legacy_plan_id'];
                    if ($legacyPlanId === '' || $legacyPlanId === $item['plan']['plan_id']) {
                        continue;
                    }

                    /** @var VtuProduct|null $legacy */
                    $legacy = $existingByNetworkCode->get("{$network}:{$legacyPlanId}");
                    if ($legacy !== null && ! isset($matchedIds[$legacy->id])) {
                        $matchedIds[$legacy->id] = true;
                        $item['existing'] = $legacy;
                    }
                }
                unset($item);
            }
            unset($items);

            // Pass 2: Park any provider_code that will change (or any orphan row colliding with a live id)
            // so cross-network id/planId swaps never trip vtu_products_provider_env_code_unique.
            foreach ($resolvedByNetwork as $items) {
                foreach ($items as $item) {
                    /** @var VtuProduct|null $existing */
                    $existing = $item['existing'];
                    if ($existing !== null && (string) $existing->provider_code !== $item['plan']['plan_id']) {
                        $existing->update([
                            'provider_code' => 'MIGRATING-' . $existing->id,
                        ]);
                    }
                }
            }

            foreach ($allExisting as $orphan) {
                if (! isset($matchedIds[$orphan->id]) && isset($targetCodes[(string) $orphan->provider_code])) {
                    $orphan->update([
                        'provider_code' => 'LEGACY-' . $orphan->provider_code . '-' . substr((string) $orphan->id, 0, 8),
                        'active' => false,
                    ]);
                }
            }

            // Pass 3: Apply updates and creations cleanly.
            foreach ($catalogueByNetwork as $network => $bundle) {
                $created = 0;
                $updated = 0;
                $retrieved = count($bundle['plans']);
                $skippedDuplicates = $bundle['skipped_duplicates'];

                foreach ($resolvedByNetwork[$network] as $item) {
                    $plan = $item['plan'];
                    $planId = $plan['plan_id'];
                    /** @var VtuProduct|null $existing */
                    $existing = $item['existing'];

                    $displayName = $this->formatPlanName(
                        network: $network,
                        name: $plan['name'],
                        type: $plan['type'],
                        validityDays: $plan['validity_days'],
                    );

                    if ($existing !== null) {
                        $previousCostKobo = $existing->provider_cost_kobo !== null
                            ? (int) $existing->provider_cost_kobo
                            : null;

                        // Preserve DANMUSA selling prices (customer_price_kobo, reseller_price_kobo, etc.) and `active`.
                        $existing->update([
                            'provider_code' => $planId,
                            'name' => $displayName,
                            'category' => $plan['type'] ?? $existing->category,
                            'allowance_label' => $plan['name'],
                            'validity_days' => $plan['validity_days'] ?? $existing->validity_days,
                            'provider_cost_kobo' => $plan['cost_kobo'],
                        ]);

                        if ($previousCostKobo !== $plan['cost_kobo']) {
                            AuditLog::create([
                                'actor_id' => null,
                                'action' => 'datasnap.provider_cost_changed',
                                'entity_type' => 'vtu_product',
                                'entity_id' => $existing->id,
                                'old_values' => [
                                    'provider_cost_kobo' => $previousCostKobo,
                                ],
                                'new_values' => [
                                    'provider_cost_kobo' => $plan['cost_kobo'],
                                    'network' => $network,
                                    'code' => $existing->code,
                                    'provider_code' => $planId,
                                    'name' => $displayName,
                                ],
                            ]);
                        }

                        $updated++;
                        continue;
                    }

                    VtuProduct::create([
                        'code' => $this->buildInternalCode($network, $planId),
                        'service' => VtuProduct::SERVICE_DATA,
                        'network' => $network,
                        'provider' => VtuProduct::PROVIDER_DATASNAP,
                        'environment' => VtuProduct::ENV_PRODUCTION,
                        'provider_code' => $planId,
                        'name' => $displayName,
                        'category' => $plan['type'],
                        'allowance_label' => $plan['name'],
                        'validity_days' => $plan['validity_days'],
                        'provider_cost_kobo' => $plan['cost_kobo'],
                        'customer_price_kobo' => 0,
                        'reseller_price_kobo' => 0,
                        'active' => false,
                    ]);
                    $created++;
                }

                $summary['networks'][$network] = [
                    'retrieved' => $retrieved,
                    'created' => $created,
                    'updated' => $updated,
                    'skipped_duplicates' => $skippedDuplicates,
                ];
                $summary['totals']['retrieved'] += $retrieved;
                $summary['totals']['created'] += $created;
                $summary['totals']['updated'] += $updated;
                $summary['totals']['skipped_duplicates'] += $skippedDuplicates;
            }
        });

        return $summary;
    }

    private function buildInternalCode(string $network, string $planId): string
    {
        $networkSlug = strtoupper(Str::slug($network));
        $hash = strtoupper(substr(hash('sha256', "datasnap:{$network}:{$planId}"), 0, 12));

        return "DS-DATA-{$networkSlug}-{$hash}";
    }

    private function formatPlanName(string $network, string $name, ?string $type, ?int $validityDays): string
    {
        $parts = [$network, $name];
        if ($type !== null && $type !== '') {
            $parts[] = $type;
        }
        $base = implode(' ', $parts);

        return $validityDays !== null && $validityDays > 0
            ? "{$base} ({$validityDays} Days)"
            : $base;
    }
}
