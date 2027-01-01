<?php

namespace App\Services\Vtu;

use App\Models\AuditLog;
use App\Models\VtuProduct;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

/**
 * Synchronises Amigo data plans from `plans_catalog.php` into `vtu_products`.
 *
 * - DANMUSA owns its internal `id` and `code` (`AMG-DATA-...`).
 * - Amigo `plan_id` is stored in `provider_code` (`provider = 'amigo'`).
 * - `price` is stored as reference `provider_cost_kobo` only.
 * - Existing DANMUSA selling prices and `active` flags are never overwritten.
 */
class AmigoCatalogueSyncService
{
    /**
     * @var array<string, string>
     */
    private const NETWORK_KEY_MAP = [
        'MTN' => 'MTN',
        'Glo' => 'Glo',
        'GLO' => 'Glo',
        'Airtel' => 'Airtel',
        'AIRTEL' => 'Airtel',
        '9mobile' => '9mobile',
        '9MOBILE' => '9mobile',
    ];

    /**
     * @return array{
     *     environment: string,
     *     networks: array<string, array{retrieved: int, created: int, updated: int}>,
     *     totals: array{retrieved: int, created: int, updated: int}
     * }
     */
    public function syncAllNetworks(): array
    {
        $catalogUrl = trim((string) config('services.amigo.catalog_url', 'https://amigo.ng/plans_catalog.php'));
        if ($catalogUrl === '' || ! str_starts_with(strtolower($catalogUrl), 'https://')) {
            throw new \RuntimeException('Amigo catalog URL must be a valid HTTPS URL.');
        }

        $timeout = max(5, min(60, (int) config('services.amigo.timeout', 25)));
        $response = null;
        $lastException = null;

        for ($attempt = 1; $attempt <= 2; $attempt++) {
            try {
                $response = Http::withOptions(['force_ip_resolve' => 'v4'])
                    ->acceptJson()
                    ->timeout($timeout)
                    ->connectTimeout(min(15, $timeout))
                    ->get($catalogUrl);
                $lastException = null;
                break;
            } catch (ConnectionException $e) {
                $lastException = $e;
                if ($attempt < 2) {
                    usleep(400_000);
                }
            }
        }

        if ($response === null) {
            throw new \RuntimeException(
                'Amigo catalogue connection failed: ' . ($lastException?->getMessage() ?? 'Unknown error')
            );
        }

        if (! $response->successful()) {
            throw new \RuntimeException("Amigo catalogue returned HTTP {$response->status()}.");
        }

        $body = $response->json();
        if (! is_array($body) || ! ($body['ok'] ?? false)) {
            throw new \RuntimeException('Amigo returned an invalid or unsuccessful catalogue payload.');
        }

        $environment = VtuProduct::configuredProviderEnvironment(VtuProduct::PROVIDER_AMIGO);
        $catalogueByNetwork = [];

        foreach ($body as $rawKey => $items) {
            if (! is_string($rawKey) || ! isset(self::NETWORK_KEY_MAP[$rawKey]) || ! is_array($items)) {
                continue;
            }

            $network = self::NETWORK_KEY_MAP[$rawKey];
            $deduped = [];

            foreach ($items as $item) {
                if (! is_array($item)) {
                    continue;
                }

                $planId = trim((string) ($item['plan_id'] ?? ''));
                $capacity = $item['data_capacity'] ?? null;
                $validity = is_numeric($item['validity'] ?? null) ? (int) $item['validity'] : null;
                $priceNgn = is_numeric($item['price'] ?? null) ? (float) $item['price'] : 0.0;
                $costKobo = (int) round($priceNgn * 100);

                if ($planId === '' || ! is_numeric($capacity) || (float) $capacity <= 0 || $costKobo <= 0) {
                    continue;
                }

                $allowance = $this->formatAllowance((float) $capacity);
                $deduped[$planId] = [
                    'plan_id' => $planId,
                    'allowance' => $allowance,
                    'validity_days' => $validity !== null && $validity > 0 ? $validity : null,
                    'cost_kobo' => $costKobo,
                ];
            }

            if ($deduped !== []) {
                $catalogueByNetwork[$network] = array_values($deduped);
            }
        }

        if ($catalogueByNetwork === []) {
            throw new \RuntimeException('Amigo catalogue contained no valid data plans.');
        }

        $summary = [
            'environment' => $environment,
            'networks' => [],
            'totals' => [
                'retrieved' => 0,
                'created' => 0,
                'updated' => 0,
            ],
        ];

        DB::transaction(function () use ($catalogueByNetwork, $environment, &$summary): void {
            $existingAll = VtuProduct::query()
                ->where('provider', VtuProduct::PROVIDER_AMIGO)
                ->where('environment', $environment)
                ->where('service', VtuProduct::SERVICE_DATA)
                ->get()
                ->keyBy(fn (VtuProduct $p): string => "{$p->network}:{$p->provider_code}");

            foreach ($catalogueByNetwork as $network => $plans) {
                $retrieved = count($plans);
                $created = 0;
                $updated = 0;

                foreach ($plans as $plan) {
                    $planId = $plan['plan_id'];
                    $validity = $plan['validity_days'];
                    $displayName = $validity !== null
                        ? "{$network} {$plan['allowance']} ({$validity} Days)"
                        : "{$network} {$plan['allowance']}";

                    /** @var VtuProduct|null $existing */
                    $existing = $existingAll->get("{$network}:{$planId}");

                    if ($existing !== null) {
                        $prevCost = $existing->provider_cost_kobo !== null
                            ? (int) $existing->provider_cost_kobo
                            : null;

                        $existing->update([
                            'name' => $displayName,
                            'allowance_label' => $plan['allowance'],
                            'validity_days' => $validity ?? $existing->validity_days,
                            'provider_cost_kobo' => $plan['cost_kobo'],
                        ]);

                        if ($prevCost !== $plan['cost_kobo']) {
                            AuditLog::create([
                                'actor_id' => null,
                                'action' => 'amigo.provider_cost_changed',
                                'entity_type' => 'vtu_product',
                                'entity_id' => $existing->id,
                                'old_values' => ['provider_cost_kobo' => $prevCost],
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
                        'code' => $this->buildInternalCode($network, $environment, $planId),
                        'service' => VtuProduct::SERVICE_DATA,
                        'network' => $network,
                        'provider' => VtuProduct::PROVIDER_AMIGO,
                        'environment' => $environment,
                        'provider_code' => $planId,
                        'name' => $displayName,
                        'category' => 'Direct',
                        'allowance_label' => $plan['allowance'],
                        'validity_days' => $validity,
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
                ];
                $summary['totals']['retrieved'] += $retrieved;
                $summary['totals']['created'] += $created;
                $summary['totals']['updated'] += $updated;
            }
        });

        return $summary;
    }

    private function formatAllowance(float $capacityGb): string
    {
        if ($capacityGb < 1.0) {
            return (int) round($capacityGb * 1000) . 'MB';
        }

        $formatted = rtrim(rtrim(number_format($capacityGb, 2, '.', ''), '0'), '.');

        return "{$formatted}GB";
    }

    private function buildInternalCode(string $network, string $environment, string $planId): string
    {
        $networkSlug = strtoupper(Str::slug($network));
        $hash = strtoupper(substr(hash('sha256', "amigo:{$environment}:{$network}:{$planId}"), 0, 12));

        return "AMG-DATA-{$networkSlug}-{$hash}";
    }
}
