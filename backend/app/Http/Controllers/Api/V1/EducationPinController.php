<?php

namespace App\Http\Controllers\Api\V1;

use App\Contracts\Integrations\EducationPinProviderInterface;
use App\Exceptions\WalletSettlementException;
use App\Http\Controllers\Controller;
use App\Http\Middleware\EnforceIdempotencyKey;
use App\Http\Requests\PurchaseEducationPinRequest;
use App\Models\EducationPinOrder;
use App\Models\EducationPinProduct;
use App\Models\EducationPinProvider;
use App\Services\Education\EducationPinService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class EducationPinController extends Controller
{
    public function __construct(
        private readonly EducationPinService $educationPinService,
    ) {}

    public function providers(): JsonResponse
    {
        $providers = EducationPinProvider::query()
            ->where('active', true)
            ->whereIn('code', EducationPinProvider::SUPPORTED_CODES)
            ->orderBy('short_name')
            ->get()
            ->map(fn (EducationPinProvider $provider) => [
                'id' => $provider->id,
                'code' => $provider->code,
                'name' => $provider->name,
                'short_name' => $provider->short_name,
                'description' => $provider->description,
                'service_fee_kobo' => $provider->service_fee_kobo,
                'active' => $provider->active,
            ])
            ->values();

        return response()->json([
            'success' => true,
            'data' => $providers,
        ]);
    }

    public function products(Request $request): JsonResponse
    {
        $providerCode = $request->query('provider_code');
        if (is_string($providerCode) && trim($providerCode) !== '') {
            $normalizedCode = strtoupper(trim($providerCode));
            if (! in_array($normalizedCode, EducationPinProvider::SUPPORTED_CODES, true)) {
                return response()->json([
                    'success' => false,
                    'message' => 'Unsupported Education PIN provider filter.',
                ], 422);
            }
        } else {
            $normalizedCode = null;
        }

        $query = EducationPinProduct::query()
            ->with('provider')
            ->where('active', true)
            ->where('price_kobo', '>', 0)
            ->whereHas('provider', function ($q) use ($normalizedCode): void {
                $q->where('active', true)->whereIn('code', EducationPinProvider::SUPPORTED_CODES);
                if ($normalizedCode !== null) {
                    $q->where('code', $normalizedCode);
                }
            });

        $products = $query
            ->orderBy('price_kobo')
            ->get()
            ->map(function (EducationPinProduct $product): array {
                $provider = $product->provider;
                $feeKobo = $product->resolveServiceFeeKobo($provider);

                return [
                    'id' => $product->id,
                    'code' => $product->code,
                    'provider_code' => $provider->code,
                    'provider_name' => $provider->name,
                    'name' => $product->name,
                    'description' => $product->description,
                    'exam_type' => $product->exam_type,
                    'exam_session' => $product->exam_session,
                    'requires_profile_code' => $product->requires_profile_code,
                    'min_quantity' => $product->min_quantity,
                    'max_quantity' => $product->max_quantity,
                    'price_kobo' => $product->price_kobo,
                    'fee_kobo' => $feeKobo,
                    'total_price_kobo' => $product->price_kobo + $feeKobo,
                    'active' => $product->active,
                ];
            })
            ->values();

        return response()->json([
            'success' => true,
            'data' => $products,
        ]);
    }

    public function purchase(PurchaseEducationPinRequest $request): JsonResponse
    {
        $idempotencyKey = (string) $request->attributes->get(
            EnforceIdempotencyKey::REQUEST_ATTRIBUTE,
            (string) $request->header(EnforceIdempotencyKey::HEADER_NAME, ''),
        );

        try {
            $result = $this->educationPinService->purchase(
                user: $request->user(),
                providerCode: (string) $request->validated('provider_code'),
                productCode: $request->validated('product_code'),
                productId: $request->validated('product_id'),
                quantity: $request->resolvedQuantity(),
                profileCode: $request->validated('profile_code'),
                customerPhone: $request->normalizedCustomerPhone(),
                idempotencyKey: $idempotencyKey,
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        }

        $order = $result['order'];
        $wallet = $result['wallet'];
        $outcome = $result['outcome'];

        $httpStatus = match ($outcome) {
            EducationPinProviderInterface::OUTCOME_SUCCESS => 201,
            EducationPinProviderInterface::OUTCOME_PENDING => 202,
            default => 502,
        };

        $response = response()->json([
            'success' => $outcome !== EducationPinProviderInterface::OUTCOME_FAILED,
            'message' => $result['message'],
            'data' => [
                // Never expose raw PINs in POST purchase responses (or idempotency cache);
                // purchasers retrieve fulfilled PINs via GET /api/v1/education/orders/{reference}.
                'order' => $this->formatOrder($order, includePins: false),
                'refunded' => $result['refunded'],
                'reversal_reference' => $result['reversal_reference'],
                'wallet' => [
                    'currency' => $wallet->currency,
                    'available_balance_kobo' => $wallet->available_balance_kobo,
                    'ledger_balance_kobo' => $wallet->ledger_balance_kobo,
                    'locked_balance_kobo' => $wallet->locked_balance_kobo,
                    'status' => $wallet->status,
                ],
            ],
        ], $httpStatus);

        if ($outcome === EducationPinProviderInterface::OUTCOME_FAILED) {
            $response->header(EnforceIdempotencyKey::PERSIST_HEADER, '1');
        }

        return $response;
    }

    public function orders(Request $request): JsonResponse
    {
        $orders = EducationPinOrder::query()
            ->where('user_id', $request->user()->id)
            ->orderByDesc('created_at')
            ->paginate(20);

        // Omit raw PIN values in bulk list responses; purchasers retrieve PINs via order detail.
        $orders->setCollection(
            $orders->getCollection()->map(fn (EducationPinOrder $order) => $this->formatOrder($order, includePins: false))
        );

        return response()->json([
            'success' => true,
            'data' => $orders,
        ]);
    }

    public function showOrder(Request $request, string $reference): JsonResponse
    {
        $reference = trim($reference);
        if ($reference === '' || preg_match('/^[\x21-\x7E]{1,128}$/', $reference) !== 1) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid Education PIN order reference.',
                'reason' => 'invalid_reference',
            ], 422);
        }

        $order = EducationPinOrder::query()->where('reference', $reference)->first();
        if ($order === null) {
            return response()->json([
                'success' => false,
                'message' => 'Education PIN order not found.',
                'reason' => 'order_not_found',
            ], 404);
        }

        if ($order->user_id !== $request->user()->id) {
            return response()->json([
                'success' => false,
                'message' => 'You are not authorized to access this Education PIN order.',
                'reason' => 'ownership_mismatch',
            ], 403);
        }

        return response()->json([
            'success' => true,
            'data' => $this->formatOrder($order, includePins: $order->status === EducationPinOrder::STATUS_SUCCESSFUL),
        ]);
    }

    /**
     * Format Education PIN order safely.
     * PIN values are NEVER included unless explicitly requested AND the order status is Successful.
     *
     * @return array<string, mixed>
     */
    private function formatOrder(EducationPinOrder $order, bool $includePins): array
    {
        $meta = is_array($order->metadata) ? $order->metadata : [];

        $payload = [
            'id' => $order->id,
            'reference' => $order->reference,
            'provider_code' => $order->provider_code,
            'provider_display_name' => $meta['provider_display_name'] ?? null,
            'product_code' => $order->product_code,
            'product_name' => $order->product_name,
            'exam_type' => $order->exam_type,
            'exam_session' => $order->exam_session,
            'quantity' => $order->quantity,
            'profile_code' => $order->profile_code,
            'customer_phone' => $order->customer_phone,
            'unit_price_kobo' => $order->unit_price_kobo,
            'amount_kobo' => $order->amount_kobo,
            'fee_kobo' => $order->fee_kobo,
            'total_charged_kobo' => $order->total_charged_kobo,
            'status' => $order->status,
            'pin_count' => $order->status === EducationPinOrder::STATUS_SUCCESSFUL ? $order->pin_count : 0,
            'refunded' => (bool) ($meta['refunded'] ?? false),
            'reversal_reference' => $meta['reversal_reference'] ?? null,
            'reconciliation_required' => (bool) $order->reconciliation_required,
            'completed_at' => $order->completed_at?->toIso8601String(),
            'created_at' => $order->created_at?->toIso8601String(),
        ];

        if ($includePins && $order->status === EducationPinOrder::STATUS_SUCCESSFUL) {
            $pins = is_array($order->delivered_pins) ? $order->delivered_pins : [];
            $payload['pins'] = array_values(array_map(fn (array $item): array => [
                'pin' => (string) ($item['pin'] ?? ''),
                'serial_number' => isset($item['serial_number']) ? (string) $item['serial_number'] : null,
            ], $pins));
        }

        return $payload;
    }
}
