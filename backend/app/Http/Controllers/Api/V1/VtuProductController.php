<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Models\VtuProduct;
use App\Services\Vtu\VtuDataProviderSettingService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class VtuProductController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $user = $request->user();
        $service = $request->query('service');
        $network = $request->query('network');

        if (is_string($service) && $service !== '' && ! in_array($service, [VtuProduct::SERVICE_AIRTIME, VtuProduct::SERVICE_DATA], true)) {
            return response()->json([
                'success' => false,
                'message' => 'Unsupported VTU service filter.',
            ], 422);
        }

        if (is_string($network) && $network !== '' && ! in_array($network, VtuProduct::SUPPORTED_NETWORKS, true)) {
            return response()->json([
                'success' => false,
                'message' => 'Unsupported network filter.',
            ], 422);
        }

        $query = VtuProduct::query()
            ->where('active', true)
            ->forActiveVtuEnvironment()
            ->whereIn('service', [VtuProduct::SERVICE_AIRTIME, VtuProduct::SERVICE_DATA])
            ->whereIn('network', VtuProduct::SUPPORTED_NETWORKS);

        if (is_string($service) && $service !== '') {
            $query->where('service', $service);
        }

        if (is_string($network) && $network !== '') {
            $query->where('network', $network);
        }

        $products = $query
            ->orderBy('service')
            ->orderBy('network')
            ->orderBy('customer_price_kobo')
            ->get()
            ->map(fn (VtuProduct $product) => $this->formatProduct($product, $user))
            ->values();

        return response()->json([
            'success' => true,
            'data' => [
                'sandbox_purchases_available' => $this->sandboxPurchasesAvailable(),
                'airtime_networks' => $products->where('service', VtuProduct::SERVICE_AIRTIME)->values(),
                'data_plans' => $products->where('service', VtuProduct::SERVICE_DATA)->values(),
                'products' => $products,
            ],
        ]);
    }

    public function airtimeNetworks(Request $request): JsonResponse
    {
        $user = $request->user();

        $networks = VtuProduct::query()
            ->where('service', VtuProduct::SERVICE_AIRTIME)
            ->where('active', true)
            ->forActiveVtuEnvironment()
            ->whereIn('network', VtuProduct::SUPPORTED_NETWORKS)
            ->orderBy('network')
            ->get()
            ->map(fn (VtuProduct $product) => $this->formatProduct($product, $user))
            ->values();

        return response()->json([
            'success' => true,
            'data' => $networks,
        ]);
    }

    public function dataPlans(Request $request): JsonResponse
    {
        $user = $request->user();
        $network = $request->query('network');

        if (is_string($network) && $network !== '' && ! in_array($network, VtuProduct::SUPPORTED_NETWORKS, true)) {
            return response()->json([
                'success' => false,
                'message' => 'Unsupported network filter.',
            ], 422);
        }

        $globalDriver = strtolower(trim((string) config('services.vtu.driver', 'null')));
        $activeDataProvider = in_array($globalDriver, ['datasnap', 'amigo'], true)
            ? app(VtuDataProviderSettingService::class)->getActiveDataProvider()
            : $globalDriver;

        $query = VtuProduct::query()
            ->where('service', VtuProduct::SERVICE_DATA)
            ->where('active', true)
            ->forActiveVtuEnvironment($activeDataProvider)
            ->whereIn('network', VtuProduct::SUPPORTED_NETWORKS)
            ->where('customer_price_kobo', '>', 0);

        if (is_string($network) && $network !== '') {
            $query->where('network', $network);
        }

        $category = $request->query('category');
        if (is_string($category) && trim($category) !== '') {
            $query->where('category', trim($category));
        }

        $plans = $query
            ->orderBy('network')
            ->orderBy('customer_price_kobo')
            ->get()
            ->map(fn (VtuProduct $product) => $this->formatProduct($product, $user))
            ->values();

        return response()->json([
            'success' => true,
            'data' => $plans,
        ]);
    }

    /**
     * Format product safely without exposing internal provider_code or credentials.
     *
     * @return array<string, mixed>
     */
    private function formatProduct(VtuProduct $product, User $user): array
    {
        $minAirtimeKobo = max(1, (int) config('services.vtu.min_airtime_ngn', 50)) * 100;
        $maxAirtimeKobo = max(50, (int) config('services.vtu.max_airtime_ngn', 50000)) * 100;

        $priceKobo = $product->service === VtuProduct::SERVICE_DATA
            ? $product->resolvePriceKoboForUser($user)
            : 0;
        $feeKobo = max(0, (int) $product->fee_kobo);

        $item = [
            'id' => $product->id,
            'code' => $product->code,
            'service' => $product->service,
            'network' => $product->network,
            'name' => $product->name,
            'category' => $product->category,
            'fee_kobo' => $feeKobo,
            'active' => $product->active,
        ];

        if ($product->service === VtuProduct::SERVICE_AIRTIME) {
            $item['min_amount_kobo'] = $minAirtimeKobo;
            $item['max_amount_kobo'] = $maxAirtimeKobo;
        } else {
            $item['allowance_label'] = $product->allowance_label;
            $item['validity_days'] = $product->validity_days;
            $item['price_kobo'] = $priceKobo;
            $item['total_price_kobo'] = $priceKobo + $feeKobo;
            $item['customer_price_kobo'] = (int) $product->customer_price_kobo;
            $item['reseller_price_kobo'] = $priceKobo;
        }

        return $item;
    }

    private function sandboxPurchasesAvailable(): bool
    {
        return ! app()->isProduction()
            && strtolower(trim((string) config('services.vtu.driver', 'null'))) === VtuProduct::PROVIDER_VTU_NG
            && VtuProduct::configuredProviderEnvironment() === VtuProduct::ENV_SANDBOX;
    }
}
