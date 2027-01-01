<?php

namespace App\Services\Vtu;

use App\Models\VtuProduct;
use Illuminate\Support\Facades\DB;

class DataSnapPricingPolicyService
{
    /**
     * Approved customer margins in kobo by upper cost bound (in kobo) and network.
     *
     * @var list<array{max_cost_kobo: int|null, margins: array<string, int>}>
     */
    private const CUSTOMER_MARGIN_TIERS = [
        [
            'max_cost_kobo' => 30000, // ₦1 – ₦300
            'margins' => ['MTN' => 2000, 'Airtel' => 2000, 'Glo' => 2500, '9mobile' => 2500],
        ],
        [
            'max_cost_kobo' => 70000, // ₦301 – ₦700
            'margins' => ['MTN' => 3000, 'Airtel' => 3000, 'Glo' => 3500, '9mobile' => 3500],
        ],
        [
            'max_cost_kobo' => 150000, // ₦701 – ₦1,500
            'margins' => ['MTN' => 4500, 'Airtel' => 4500, 'Glo' => 5000, '9mobile' => 5500],
        ],
        [
            'max_cost_kobo' => 300000, // ₦1,501 – ₦3,000
            'margins' => ['MTN' => 6500, 'Airtel' => 6500, 'Glo' => 7500, '9mobile' => 8000],
        ],
        [
            'max_cost_kobo' => 700000, // ₦3,001 – ₦7,000
            'margins' => ['MTN' => 10000, 'Airtel' => 10000, 'Glo' => 11500, '9mobile' => 12500],
        ],
        [
            'max_cost_kobo' => null, // Above ₦7,000
            'margins' => ['MTN' => 15000, 'Airtel' => 15000, 'Glo' => 17500, '9mobile' => 20000],
        ],
    ];

    /**
     * Round kobo amount UP to the next ₦5 (500 kobo).
     */
    public static function roundUpToNext5NairaKobo(int $amountKobo): int
    {
        if ($amountKobo <= 0) {
            return 0;
        }

        return (int) (ceil($amountKobo / 500) * 500);
    }

    /**
     * @return array{
     *     customer_margin_kobo: int,
     *     reseller_margin_kobo: int,
     *     customer_price_kobo: int,
     *     reseller_price_kobo: int
     * }
     */
    public function calculateForProduct(int $providerCostKobo, string $network): array
    {
        if ($providerCostKobo <= 0) {
            throw new \InvalidArgumentException('Provider cost must be greater than zero.');
        }

        $normalizedNetwork = $this->normalizeNetwork($network);
        $customerMarginKobo = $this->resolveCustomerMarginKobo($providerCostKobo, $normalizedNetwork);

        // Reseller margin = 60% of customer margin, rounded UP to the next ₦5 (500 kobo).
        $rawResellerMarginKobo = (int) ceil($customerMarginKobo * 0.60);
        $resellerMarginKobo = self::roundUpToNext5NairaKobo($rawResellerMarginKobo);

        $customerPriceKobo = max(
            $providerCostKobo,
            self::roundUpToNext5NairaKobo($providerCostKobo + $customerMarginKobo)
        );
        $resellerPriceKobo = max(
            $providerCostKobo,
            self::roundUpToNext5NairaKobo($providerCostKobo + $resellerMarginKobo)
        );

        return [
            'customer_margin_kobo' => $customerPriceKobo - $providerCostKobo,
            'reseller_margin_kobo' => $resellerPriceKobo - $providerCostKobo,
            'customer_price_kobo' => $customerPriceKobo,
            'reseller_price_kobo' => $resellerPriceKobo,
        ];
    }

    /**
     * Preview or apply approved pricing to local DataSnap data plans without activating any products
     * or altering provider_cost_kobo, provider_code, or VTU.ng products.
     *
     * @return array{
     *     total_plans: int,
     *     valid_plans: int,
     *     invalid_cost_plans: list<array{id: string, code: string, network: string, name: string, provider_cost_kobo: int|null}>,
     *     by_network: array<string, array{count: int, min_margin_kobo: int, max_margin_kobo: int, avg_margin_kobo: int}>,
     *     items: list<array{
     *         id: string,
     *         code: string,
     *         provider_code: string|null,
     *         network: string,
     *         name: string,
     *         provider_cost_kobo: int,
     *         customer_price_kobo: int,
     *         reseller_price_kobo: int,
     *         customer_margin_kobo: int,
     *         reseller_margin_kobo: int
     *     }>,
     *     applied: bool
     * }
     */
    public function process(bool $apply = false): array
    {
        $products = VtuProduct::query()
            ->where('provider', VtuProduct::PROVIDER_DATASNAP)
            ->where('service', VtuProduct::SERVICE_DATA)
            ->orderBy('network')
            ->orderBy('provider_cost_kobo')
            ->orderBy('name')
            ->get();

        $invalidCostPlans = [];
        $items = [];
        $networkBuckets = [];
        $updates = [];

        foreach ($products as $product) {
            $costKobo = $product->provider_cost_kobo !== null ? (int) $product->provider_cost_kobo : 0;
            $network = (string) ($product->network ?? '');

            if ($costKobo <= 0 || ! in_array($this->normalizeNetworkOrNull($network), VtuProduct::SUPPORTED_NETWORKS, true)) {
                $invalidCostPlans[] = [
                    'id' => (string) $product->id,
                    'code' => (string) $product->code,
                    'network' => $network,
                    'name' => (string) $product->name,
                    'provider_cost_kobo' => $product->provider_cost_kobo !== null ? (int) $product->provider_cost_kobo : null,
                ];
                continue;
            }

            $calc = $this->calculateForProduct($costKobo, $network);
            $normNet = $this->normalizeNetwork($network);

            $items[] = [
                'id' => (string) $product->id,
                'code' => (string) $product->code,
                'provider_code' => $product->provider_code !== null ? (string) $product->provider_code : null,
                'network' => $normNet,
                'name' => (string) $product->name,
                'provider_cost_kobo' => $costKobo,
                'customer_price_kobo' => $calc['customer_price_kobo'],
                'reseller_price_kobo' => $calc['reseller_price_kobo'],
                'customer_margin_kobo' => $calc['customer_margin_kobo'],
                'reseller_margin_kobo' => $calc['reseller_margin_kobo'],
            ];

            $networkBuckets[$normNet][] = $calc['customer_margin_kobo'];
            $updates[] = [
                'product' => $product,
                'customer_price_kobo' => $calc['customer_price_kobo'],
                'reseller_price_kobo' => $calc['reseller_price_kobo'],
            ];
        }

        if ($apply && $updates !== []) {
            DB::transaction(function () use ($updates): void {
                foreach ($updates as $u) {
                    /** @var VtuProduct $product */
                    $product = $u['product'];
                    $product->customer_price_kobo = $u['customer_price_kobo'];
                    $product->reseller_price_kobo = $u['reseller_price_kobo'];
                    $product->save();
                }
            });
        }

        $byNetwork = [];
        foreach (VtuProduct::SUPPORTED_NETWORKS as $net) {
            $margins = $networkBuckets[$net] ?? [];
            $count = count($margins);
            $byNetwork[$net] = [
                'count' => $count,
                'min_margin_kobo' => $count > 0 ? min($margins) : 0,
                'max_margin_kobo' => $count > 0 ? max($margins) : 0,
                'avg_margin_kobo' => $count > 0 ? (int) round(array_sum($margins) / $count) : 0,
            ];
        }

        return [
            'total_plans' => $products->count(),
            'valid_plans' => count($items),
            'invalid_cost_plans' => $invalidCostPlans,
            'by_network' => $byNetwork,
            'items' => $items,
            'applied' => $apply,
        ];
    }

    private function resolveCustomerMarginKobo(int $costKobo, string $network): int
    {
        foreach (self::CUSTOMER_MARGIN_TIERS as $tier) {
            if ($tier['max_cost_kobo'] === null || $costKobo <= $tier['max_cost_kobo']) {
                return $tier['margins'][$network];
            }
        }

        return 15000;
    }

    private function normalizeNetwork(string $network): string
    {
        return $this->normalizeNetworkOrNull($network)
            ?? throw new \InvalidArgumentException("Unsupported DataSnap network [{$network}].");
    }

    private function normalizeNetworkOrNull(string $network): ?string
    {
        return match (strtoupper(trim($network))) {
            'MTN' => 'MTN',
            'AIRTEL' => 'Airtel',
            'GLO' => 'Glo',
            '9MOBILE', 'T2MOBILE' => '9mobile',
            default => null,
        };
    }
}
