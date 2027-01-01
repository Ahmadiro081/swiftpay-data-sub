<?php

namespace App\Http\Controllers\Api\V1;

use App\Contracts\Integrations\CableTvProviderInterface;
use App\Exceptions\CableTvProviderException;
use App\Exceptions\WalletSettlementException;
use App\Http\Controllers\Controller;
use App\Http\Middleware\EnforceIdempotencyKey;
use App\Http\Requests\PurchaseCableTvRequest;
use App\Http\Requests\ValidateCableTvSmartcardRequest;
use App\Models\CableTvOrder;
use App\Models\CableTvPackage;
use App\Models\CableTvProvider;
use App\Services\CableTv\CableTvService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class CableTvController extends Controller
{
    public function __construct(
        private readonly CableTvService $cableTvService,
    ) {}

    public function providers(): JsonResponse
    {
        $providers = CableTvProvider::query()
            ->where('active', true)
            ->whereIn('code', CableTvProvider::SUPPORTED_CODES)
            ->orderBy('short_name')
            ->get()
            ->map(fn (CableTvProvider $provider) => [
                'id' => $provider->id,
                'code' => $provider->code,
                'name' => $provider->name,
                'short_name' => $provider->short_name,
                'supports_renewal' => $provider->supports_renewal,
                'supports_bouquet_change' => $provider->supports_bouquet_change,
                'service_fee_kobo' => $provider->service_fee_kobo,
                'active' => $provider->active,
            ])
            ->values();

        return response()->json([
            'success' => true,
            'data' => $providers,
        ]);
    }

    public function packages(Request $request): JsonResponse
    {
        $providerCode = $request->query('provider_code');
        if (is_string($providerCode) && trim($providerCode) !== '') {
            $normalizedCode = strtoupper(trim($providerCode));
            if (! in_array($normalizedCode, CableTvProvider::SUPPORTED_CODES, true)) {
                return response()->json([
                    'success' => false,
                    'message' => 'Unsupported Cable TV provider filter.',
                ], 422);
            }
        } else {
            $normalizedCode = null;
        }

        $query = CableTvPackage::query()
            ->with('provider')
            ->where('active', true)
            ->where('price_kobo', '>', 0)
            ->whereHas('provider', function ($q) use ($normalizedCode): void {
                $q->where('active', true)->whereIn('code', CableTvProvider::SUPPORTED_CODES);
                if ($normalizedCode !== null) {
                    $q->where('code', $normalizedCode);
                }
            });

        $packages = $query
            ->orderBy('price_kobo')
            ->get()
            ->map(function (CableTvPackage $package): array {
                $provider = $package->provider;
                $feeKobo = $package->resolveServiceFeeKobo($provider);

                return [
                    'id' => $package->id,
                    'code' => $package->code,
                    'provider_code' => $provider->code,
                    'provider_name' => $provider->name,
                    'name' => $package->name,
                    'description' => $package->description,
                    'duration_months' => $package->duration_months,
                    'validity_days' => $package->validity_days,
                    'price_kobo' => $package->price_kobo,
                    'fee_kobo' => $feeKobo,
                    'total_price_kobo' => $package->price_kobo + $feeKobo,
                    'active' => $package->active,
                ];
            })
            ->values();

        return response()->json([
            'success' => true,
            'data' => $packages,
        ]);
    }

    public function validateSmartcard(ValidateCableTvSmartcardRequest $request): JsonResponse
    {
        try {
            $verified = $this->cableTvService->validateSmartcard(
                providerCode: (string) $request->validated('provider_code'),
                smartcardNumber: $request->normalizedSmartcardNumber(),
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        } catch (CableTvProviderException $e) {
            $status = $e->httpStatus === 503 ? 503 : 502;

            return response()->json([
                'success' => false,
                'message' => 'Unable to validate smartcard with Cable TV provider at this time.',
            ], $status);
        }

        $provider = $verified['provider'];

        return response()->json([
            'success' => true,
            'message' => $verified['message'],
            'data' => [
                'valid' => true,
                'provider_code' => $provider->code,
                'provider_name' => $provider->name,
                'smartcard_number' => $verified['smartcard_number'],
                'customer_name' => $verified['customer_name'],
                'customer_status' => $verified['customer_status'],
                'current_bouquet' => $verified['current_bouquet'],
                'due_date' => $verified['due_date'],
                'service_fee_kobo' => $provider->service_fee_kobo,
            ],
        ]);
    }

    public function purchase(PurchaseCableTvRequest $request): JsonResponse
    {
        $idempotencyKey = (string) $request->attributes->get(
            EnforceIdempotencyKey::REQUEST_ATTRIBUTE,
            (string) $request->header(EnforceIdempotencyKey::HEADER_NAME, ''),
        );

        try {
            $result = $this->cableTvService->purchase(
                user: $request->user(),
                providerCode: (string) $request->validated('provider_code'),
                packageCode: $request->validated('package_code'),
                packageId: $request->validated('package_id'),
                smartcardNumber: $request->normalizedSmartcardNumber(),
                subscriptionType: $request->subscriptionType(),
                requestedDurationMonths: $request->validated('duration_months') !== null
                    ? (int) $request->validated('duration_months')
                    : null,
                customerPhone: $request->normalizedCustomerPhone(),
                idempotencyKey: $idempotencyKey,
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        } catch (CableTvProviderException $e) {
            // Reached only when pre-debit smartcard validation failed externally (zero wallet debit).
            $status = $e->httpStatus === 503 ? 503 : 502;

            return response()->json([
                'success' => false,
                'message' => 'Unable to verify smartcard with Cable TV provider. Your wallet was not debited.',
            ], $status);
        }

        $order = $result['order'];
        $wallet = $result['wallet'];
        $outcome = $result['outcome'];

        $httpStatus = match ($outcome) {
            CableTvProviderInterface::OUTCOME_SUCCESS => 201,
            CableTvProviderInterface::OUTCOME_PENDING => 202,
            default => 502,
        };

        $response = response()->json([
            'success' => $outcome !== CableTvProviderInterface::OUTCOME_FAILED,
            'message' => $result['message'],
            'data' => [
                'order' => $this->formatOrder($order),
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

        if ($outcome === CableTvProviderInterface::OUTCOME_FAILED) {
            $response->header(EnforceIdempotencyKey::PERSIST_HEADER, '1');
        }

        return $response;
    }

    public function orders(Request $request): JsonResponse
    {
        $orders = CableTvOrder::query()
            ->where('user_id', $request->user()->id)
            ->orderByDesc('created_at')
            ->paginate(20);

        $orders->setCollection(
            $orders->getCollection()->map(fn (CableTvOrder $order) => $this->formatOrder($order))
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
                'message' => 'Invalid Cable TV order reference.',
                'reason' => 'invalid_reference',
            ], 422);
        }

        $order = CableTvOrder::query()->where('reference', $reference)->first();
        if ($order === null) {
            return response()->json([
                'success' => false,
                'message' => 'Cable TV order not found.',
                'reason' => 'order_not_found',
            ], 404);
        }

        if ($order->user_id !== $request->user()->id) {
            return response()->json([
                'success' => false,
                'message' => 'You are not authorized to access this Cable TV order.',
                'reason' => 'ownership_mismatch',
            ], 403);
        }

        return response()->json([
            'success' => true,
            'data' => $this->formatOrder($order),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function formatOrder(CableTvOrder $order): array
    {
        $meta = is_array($order->metadata) ? $order->metadata : [];

        return [
            'id' => $order->id,
            'reference' => $order->reference,
            'provider_code' => $order->provider_code,
            'provider_display_name' => $meta['provider_display_name'] ?? null,
            'package_code' => $order->package_code,
            'package_name' => $order->package_name,
            'subscription_type' => $order->subscription_type,
            'duration_months' => $order->duration_months,
            'smartcard_number' => $order->smartcard_number,
            'customer_name' => $order->customer_name,
            'customer_status' => $order->customer_status,
            'current_bouquet' => $order->current_bouquet,
            'customer_phone' => $order->customer_phone,
            'amount_kobo' => $order->amount_kobo,
            'fee_kobo' => $order->fee_kobo,
            'total_charged_kobo' => $order->total_charged_kobo,
            'status' => $order->status,
            'refunded' => (bool) ($meta['refunded'] ?? false),
            'reversal_reference' => $meta['reversal_reference'] ?? null,
            'reconciliation_required' => (bool) $order->reconciliation_required,
            'completed_at' => $order->completed_at?->toIso8601String(),
            'created_at' => $order->created_at?->toIso8601String(),
        ];
    }
}
