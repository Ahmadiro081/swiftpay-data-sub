<?php

namespace App\Http\Controllers\Api\V1;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\WalletSettlementException;
use App\Http\Controllers\Controller;
use App\Http\Middleware\EnforceIdempotencyKey;
use App\Http\Requests\PurchaseAirtimeRequest;
use App\Http\Requests\PurchaseDataRequest;
use App\Models\VtuOrder;
use App\Services\Vtu\VtuPurchaseService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class VtuOrderController extends Controller
{
    public function __construct(
        private readonly VtuPurchaseService $purchaseService,
    ) {}

    public function purchaseAirtime(PurchaseAirtimeRequest $request): JsonResponse
    {
        $idempotencyKey = (string) $request->attributes->get(
            EnforceIdempotencyKey::REQUEST_ATTRIBUTE,
            (string) $request->header(EnforceIdempotencyKey::HEADER_NAME, ''),
        );

        try {
            $result = $this->purchaseService->purchaseAirtime(
                user: $request->user(),
                network: (string) $request->validated('network'),
                normalizedPhone: $request->normalizedPhone(),
                amountKobo: $request->amountKobo(),
                idempotencyKey: $idempotencyKey,
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        }

        return $this->buildPurchaseResponse($result);
    }

    public function purchaseData(PurchaseDataRequest $request): JsonResponse
    {
        $idempotencyKey = (string) $request->attributes->get(
            EnforceIdempotencyKey::REQUEST_ATTRIBUTE,
            (string) $request->header(EnforceIdempotencyKey::HEADER_NAME, ''),
        );

        try {
            $result = $this->purchaseService->purchaseData(
                user: $request->user(),
                productCode: $request->validated('product_code'),
                productId: $request->validated('product_id'),
                expectedNetwork: $request->validated('network'),
                normalizedPhone: $request->normalizedPhone(),
                idempotencyKey: $idempotencyKey,
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        }

        return $this->buildPurchaseResponse($result);
    }

    public function index(Request $request): JsonResponse
    {
        $orders = VtuOrder::query()
            ->where('user_id', $request->user()->id)
            ->orderByDesc('created_at')
            ->paginate(20);

        $orders->setCollection(
            $orders->getCollection()->map(fn (VtuOrder $order) => $this->formatOrder($order))
        );

        return response()->json([
            'success' => true,
            'data' => $orders,
        ]);
    }

    public function show(Request $request, string $reference): JsonResponse
    {
        $reference = trim($reference);
        if ($reference === '' || preg_match('/^[\x21-\x7E]{1,128}$/', $reference) !== 1) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid order reference.',
                'reason' => 'invalid_reference',
            ], 422);
        }

        $order = VtuOrder::query()->where('reference', $reference)->first();
        if ($order === null) {
            return response()->json([
                'success' => false,
                'message' => 'VTU order not found.',
                'reason' => 'order_not_found',
            ], 404);
        }

        if ($order->user_id !== $request->user()->id) {
            return response()->json([
                'success' => false,
                'message' => 'You are not authorized to access this order.',
                'reason' => 'ownership_mismatch',
            ], 403);
        }

        if ($order->status === VtuOrder::STATUS_PENDING) {
            try {
                $reconciled = $this->purchaseService->reconcileOrder($order->reference);
                $order = $reconciled['order'];
            } catch (\Throwable) {
                // Keep existing Pending state if upstream requery is temporarily unavailable.
            }
        }

        return response()->json([
            'success' => true,
            'data' => $this->formatOrder($order),
        ]);
    }

    /**
     * @param  array{
     *     outcome: string,
     *     order: VtuOrder,
     *     wallet: \App\Models\Wallet,
     *     refunded: bool,
     *     reversal_reference: ?string,
     *     message: string
     * }  $result
     */
    private function buildPurchaseResponse(array $result): JsonResponse
    {
        $order = $result['order'];
        $wallet = $result['wallet'];
        $outcome = $result['outcome'];

        $httpStatus = match ($outcome) {
            VtuProviderInterface::OUTCOME_SUCCESS => 201,
            VtuProviderInterface::OUTCOME_PENDING => 202,
            default => 502,
        };

        $response = response()->json([
            'success' => $outcome !== VtuProviderInterface::OUTCOME_FAILED,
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

        // Cache already-debited & refunded provider failures under the Idempotency-Key so
        // duplicate retries do not re-debit or re-dispatch a second VTU order.
        if ($outcome === VtuProviderInterface::OUTCOME_FAILED) {
            $response->header(EnforceIdempotencyKey::PERSIST_HEADER, '1');
        }

        return $response;
    }

    /**
     * Sanitize VTU order output — never expose raw upstream secrets or internal credentials.
     *
     * @return array<string, mixed>
     */
    private function formatOrder(VtuOrder $order): array
    {
        $meta = is_array($order->metadata) ? $order->metadata : [];

        return [
            'id' => $order->id,
            'reference' => $order->reference,
            'service' => $order->service,
            'network' => $order->network,
            'recipient' => $order->recipient,
            'product_code' => $meta['product_code'] ?? null,
            'product_name' => $meta['product_name'] ?? null,
            'amount_kobo' => $order->amount_kobo,
            'fee_kobo' => $order->fee_kobo,
            'total_charged_kobo' => $order->total_charged_kobo,
            'status' => $order->status,
            'refunded' => (bool) ($meta['refunded'] ?? false),
            'reversal_reference' => $meta['reversal_reference'] ?? null,
            'reconciliation_required' => (bool) ($meta['reconciliation_required'] ?? false),
            'completed_at' => $order->completed_at?->toIso8601String(),
            'created_at' => $order->created_at?->toIso8601String(),
        ];
    }
}
