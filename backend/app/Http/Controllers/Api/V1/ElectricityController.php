<?php

namespace App\Http\Controllers\Api\V1;

use App\Contracts\Integrations\ElectricityProviderInterface;
use App\Exceptions\ElectricityProviderException;
use App\Exceptions\WalletSettlementException;
use App\Http\Controllers\Controller;
use App\Http\Middleware\EnforceIdempotencyKey;
use App\Http\Requests\PurchaseElectricityRequest;
use App\Http\Requests\ValidateElectricityMeterRequest;
use App\Models\ElectricityOrder;
use App\Models\ElectricityProvider;
use App\Services\Electricity\ElectricityBillService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ElectricityController extends Controller
{
    public function __construct(
        private readonly ElectricityBillService $electricityService,
    ) {}

    public function providers(): JsonResponse
    {
        $providers = ElectricityProvider::query()
            ->where('active', true)
            ->orderBy('short_name')
            ->get()
            ->map(fn (ElectricityProvider $disco) => [
                'id' => $disco->id,
                'code' => $disco->code,
                'name' => $disco->name,
                'short_name' => $disco->short_name,
                'states_covered' => $disco->states_covered,
                'supports_prepaid' => $disco->supports_prepaid,
                'supports_postpaid' => $disco->supports_postpaid,
                'min_amount_kobo' => $disco->min_amount_kobo,
                'max_amount_kobo' => $disco->max_amount_kobo,
                'service_fee_kobo' => $disco->service_fee_kobo,
                'active' => $disco->active,
            ])
            ->values();

        return response()->json([
            'success' => true,
            'data' => $providers,
        ]);
    }

    public function validateMeter(ValidateElectricityMeterRequest $request): JsonResponse
    {
        try {
            $verified = $this->electricityService->validateMeter(
                discoCode: (string) $request->validated('disco_code'),
                meterNumber: $request->normalizedMeterNumber(),
                meterType: (string) $request->validated('meter_type'),
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        } catch (ElectricityProviderException $e) {
            $status = $e->httpStatus === 503 ? 503 : 502;

            return response()->json([
                'success' => false,
                'message' => 'Unable to validate meter with electricity provider at this time.',
            ], $status);
        }

        $disco = $verified['disco'];

        return response()->json([
            'success' => true,
            'message' => $verified['message'],
            'data' => [
                'valid' => true,
                'disco_code' => $disco->code,
                'disco_name' => $disco->name,
                'meter_number' => $verified['meter_number'],
                'meter_type' => $verified['meter_type'],
                'customer_name' => $verified['customer_name'],
                'customer_address' => $verified['customer_address'],
                'tariff_class' => $verified['tariff_class'],
                'min_amount_kobo' => $disco->min_amount_kobo,
                'max_amount_kobo' => $disco->max_amount_kobo,
                'service_fee_kobo' => $disco->service_fee_kobo,
            ],
        ]);
    }

    public function purchase(PurchaseElectricityRequest $request): JsonResponse
    {
        $idempotencyKey = (string) $request->attributes->get(
            EnforceIdempotencyKey::REQUEST_ATTRIBUTE,
            (string) $request->header(EnforceIdempotencyKey::HEADER_NAME, ''),
        );

        try {
            $result = $this->electricityService->purchase(
                user: $request->user(),
                discoCode: (string) $request->validated('disco_code'),
                meterNumber: $request->normalizedMeterNumber(),
                meterType: (string) $request->validated('meter_type'),
                amountKobo: $request->amountKobo(),
                customerPhone: $request->normalizedCustomerPhone(),
                idempotencyKey: $idempotencyKey,
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        } catch (ElectricityProviderException $e) {
            // Reached only when pre-debit meter validation failed externally (zero wallet debit).
            $status = $e->httpStatus === 503 ? 503 : 502;

            return response()->json([
                'success' => false,
                'message' => 'Unable to verify meter with electricity provider. Your wallet was not debited.',
            ], $status);
        }

        $order = $result['order'];
        $wallet = $result['wallet'];
        $outcome = $result['outcome'];

        $httpStatus = match ($outcome) {
            ElectricityProviderInterface::OUTCOME_SUCCESS => 201,
            ElectricityProviderInterface::OUTCOME_PENDING => 202,
            default => 502,
        };

        $response = response()->json([
            'success' => $outcome !== ElectricityProviderInterface::OUTCOME_FAILED,
            'message' => $result['message'],
            'data' => [
                // Never expose prepaid electricity tokens in POST purchase responses or idempotency cache;
                // purchasers retrieve tokens via GET /api/v1/electricity/orders/{reference}.
                'order' => $this->formatOrder($order, includeToken: false),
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

        if ($outcome === ElectricityProviderInterface::OUTCOME_FAILED) {
            $response->header(EnforceIdempotencyKey::PERSIST_HEADER, '1');
        }

        return $response;
    }

    public function orders(Request $request): JsonResponse
    {
        $orders = ElectricityOrder::query()
            ->where('user_id', $request->user()->id)
            ->orderByDesc('created_at')
            ->paginate(20);

        $orders->setCollection(
            $orders->getCollection()->map(fn (ElectricityOrder $order) => $this->formatOrder($order, includeToken: false))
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
                'message' => 'Invalid electricity order reference.',
                'reason' => 'invalid_reference',
            ], 422);
        }

        $order = ElectricityOrder::query()->where('reference', $reference)->first();
        if ($order === null) {
            return response()->json([
                'success' => false,
                'message' => 'Electricity order not found.',
                'reason' => 'order_not_found',
            ], 404);
        }

        if ($order->user_id !== $request->user()->id) {
            return response()->json([
                'success' => false,
                'message' => 'You are not authorized to access this electricity order.',
                'reason' => 'ownership_mismatch',
            ], 403);
        }

        return response()->json([
            'success' => true,
            'data' => $this->formatOrder($order, includeToken: $order->status === ElectricityOrder::STATUS_SUCCESSFUL),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function formatOrder(ElectricityOrder $order, bool $includeToken): array
    {
        $meta = is_array($order->metadata) ? $order->metadata : [];

        $payload = [
            'id' => $order->id,
            'reference' => $order->reference,
            'disco_code' => $order->disco_code,
            'disco_name' => $meta['disco_name'] ?? null,
            'meter_number' => $order->meter_number,
            'meter_type' => $order->meter_type,
            'customer_name' => $order->customer_name,
            'customer_address' => $order->customer_address,
            'customer_phone' => $order->customer_phone,
            'amount_kobo' => $order->amount_kobo,
            'fee_kobo' => $order->fee_kobo,
            'total_charged_kobo' => $order->total_charged_kobo,
            'status' => $order->status,
            'has_token' => $order->status === ElectricityOrder::STATUS_SUCCESSFUL && is_string($order->token) && $order->token !== '',
            'units' => $order->units,
            'refunded' => (bool) ($meta['refunded'] ?? false),
            'reversal_reference' => $meta['reversal_reference'] ?? null,
            'reconciliation_required' => (bool) $order->reconciliation_required,
            'completed_at' => $order->completed_at?->toIso8601String(),
            'created_at' => $order->created_at?->toIso8601String(),
        ];

        if ($includeToken && $order->status === ElectricityOrder::STATUS_SUCCESSFUL) {
            $payload['token'] = $order->token;
        }

        return $payload;
    }
}
