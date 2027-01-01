<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Exceptions\WalletSettlementException;
use App\Models\AuditLog;
use App\Models\VtuOrder;
use App\Models\WalletTransaction;
use App\Services\WalletLedgerService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class AdminTransactionController extends Controller
{
    private const DEFAULT_PER_PAGE = 20;
    private const MAX_PER_PAGE = 100;

    /**
     * Friendly type filters mapped to canonical wallet_transactions.source values.
     *
     * @var array<string, list<string>>
     */
    private const TYPE_SOURCE_MAP = [
        'data' => [WalletTransaction::SOURCE_VTU_DATA],
        'airtime' => [WalletTransaction::SOURCE_VTU_AIRTIME],
        'bills' => [WalletTransaction::SOURCE_VTU_BILL],
        'funding' => [WalletTransaction::SOURCE_DEPOSIT_PAYSTACK, WalletTransaction::SOURCE_DEPOSIT_BANK_TRANSFER],
        'deposit' => [WalletTransaction::SOURCE_DEPOSIT_PAYSTACK, WalletTransaction::SOURCE_DEPOSIT_BANK_TRANSFER],
        'deposits' => [WalletTransaction::SOURCE_DEPOSIT_PAYSTACK, WalletTransaction::SOURCE_DEPOSIT_BANK_TRANSFER],
        'commission' => [WalletTransaction::SOURCE_COMMISSION_PAYOUT],
        'withdrawal' => [WalletTransaction::SOURCE_WITHDRAWAL],
        'withdrawals' => [WalletTransaction::SOURCE_WITHDRAWAL],
        'reversal' => [WalletTransaction::SOURCE_ORDER_REVERSAL],
        'reversals' => [WalletTransaction::SOURCE_ORDER_REVERSAL],
        'adjustment' => [WalletTransaction::SOURCE_ADMIN_ADJUSTMENT],
        'adjustments' => [WalletTransaction::SOURCE_ADMIN_ADJUSTMENT],
    ];

    /**
     * GET /api/v1/admin/transactions
     *
     * Read-only paginated platform transaction ledger for authenticated administrators.
     * Supports search (reference, description, customer name/email/phone), type/source,
     * direction, status, and date range (from_date / to_date) filters.
     */
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'from_date' => ['nullable', 'date_format:Y-m-d'],
            'to_date' => ['nullable', 'date_format:Y-m-d'],
            'date_from' => ['nullable', 'date_format:Y-m-d'],
            'date_to' => ['nullable', 'date_format:Y-m-d'],
        ]);

        $perPage = $this->resolvePerPage($request);
        $search = $this->resolveSearch($request);
        $statusFilter = $this->normalizeStatusFilter($request->query('status'));
        $directionFilter = $this->normalizeDirectionFilter($request->query('direction'));
        $sourceFilters = $this->resolveSourceFilters($request->query('type') ?? $request->query('source'));

        $fromDateRaw = $validated['from_date'] ?? $validated['date_from'] ?? null;
        $toDateRaw = $validated['to_date'] ?? $validated['date_to'] ?? null;

        if ($fromDateRaw !== null && $toDateRaw !== null && $fromDateRaw > $toDateRaw) {
            return response()->json([
                'success' => false,
                'message' => 'The start date cannot be later than the end date.',
            ], 422);
        }

        $query = WalletTransaction::query()
            ->leftJoin('users', 'users.id', '=', 'wallet_transactions.user_id')
            ->leftJoin('vtu_orders', 'vtu_orders.id', '=', 'wallet_transactions.related_order_id')
            ->select([
                'wallet_transactions.id',
                'wallet_transactions.wallet_id',
                'wallet_transactions.user_id',
                'wallet_transactions.reference',
                'wallet_transactions.direction',
                'wallet_transactions.source',
                'wallet_transactions.amount_kobo',
                'wallet_transactions.balance_before_kobo',
                'wallet_transactions.balance_after_kobo',
                'wallet_transactions.status',
                'wallet_transactions.description',
                'wallet_transactions.related_order_id',
                'wallet_transactions.created_at',
                'users.full_name as customer_full_name',
                'users.email as customer_email',
                'users.phone as customer_phone',
                'users.role as customer_role',
                'users.status as customer_status',
                'vtu_orders.reference as order_reference',
                'vtu_orders.service as order_service',
                'vtu_orders.network as order_network',
                'vtu_orders.recipient as order_recipient',
                'vtu_orders.status as order_status',
                'vtu_orders.metadata as order_metadata',
                'vtu_orders.completed_at as order_completed_at',
            ]);

        if ($statusFilter !== null) {
            $query->whereRaw(
                "LOWER(COALESCE(CASE WHEN wallet_transactions.direction = 'debit' THEN vtu_orders.status ELSE NULL END, wallet_transactions.status)) = ?",
                [strtolower($statusFilter)]
            );
        }

        if ($directionFilter !== null) {
            $query->where('wallet_transactions.direction', $directionFilter);
        }

        if ($sourceFilters !== null) {
            $query->whereIn('wallet_transactions.source', $sourceFilters);
        }

        if ($fromDateRaw !== null) {
            $query->where(
                'wallet_transactions.created_at',
                '>=',
                Carbon::createFromFormat('Y-m-d', $fromDateRaw)->startOfDay()
            );
        }

        if ($toDateRaw !== null) {
            $query->where(
                'wallet_transactions.created_at',
                '<=',
                Carbon::createFromFormat('Y-m-d', $toDateRaw)->endOfDay()
            );
        }

        if ($search !== '') {
            $like = '%' . $this->escapeLike($search) . '%';
            $query->where(function (Builder $q) use ($like): void {
                $q->whereRaw("LOWER(wallet_transactions.reference) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(wallet_transactions.description, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(users.full_name, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(users.email, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(users.phone, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(vtu_orders.reference, '')) LIKE ? ESCAPE '!'", [$like]);
            });
        }

        $summary = $this->computeSummary(clone $query);

        $paginator = $query
            ->orderByDesc('wallet_transactions.created_at')
            ->paginate($perPage);

        $items = array_map(
            fn (WalletTransaction $row): array => $this->serializeTransactionRow($row),
            $paginator->items()
        );

        return response()->json([
            'success' => true,
            'message' => 'Platform transactions retrieved successfully.',
            'data' => [
                'items' => $items,
                'summary' => $summary,
                'pagination' => [
                    'current_page' => $paginator->currentPage(),
                    'per_page' => $paginator->perPage(),
                    'total' => $paginator->total(),
                    'last_page' => $paginator->lastPage(),
                    'from' => $paginator->firstItem(),
                    'to' => $paginator->lastItem(),
                ],
            ],
        ]);
    }

    /**
     * GET /api/v1/admin/transactions/{id}
     *
     * Read-only transaction detail view for authenticated administrators.
     * Excludes internal idempotency keys, provider secrets, and sensitive auth columns.
     */
    public function show(string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid transaction identifier format.',
            ], 422);
        }

        $row = WalletTransaction::query()
            ->leftJoin('users', 'users.id', '=', 'wallet_transactions.user_id')
            ->leftJoin('wallets', 'wallets.id', '=', 'wallet_transactions.wallet_id')
            ->leftJoin('vtu_orders', 'vtu_orders.id', '=', 'wallet_transactions.related_order_id')
            ->where('wallet_transactions.id', $id)
            ->select([
                'wallet_transactions.id',
                'wallet_transactions.wallet_id',
                'wallet_transactions.user_id',
                'wallet_transactions.reference',
                'wallet_transactions.direction',
                'wallet_transactions.source',
                'wallet_transactions.amount_kobo',
                'wallet_transactions.balance_before_kobo',
                'wallet_transactions.balance_after_kobo',
                'wallet_transactions.status',
                'wallet_transactions.description',
                'wallet_transactions.related_order_id',
                'wallet_transactions.created_at',
                'users.full_name as customer_full_name',
                'users.email as customer_email',
                'users.phone as customer_phone',
                'users.role as customer_role',
                'users.status as customer_status',
                'wallets.currency as wallet_currency',
                'wallets.status as wallet_status',
                'wallets.available_balance_kobo as wallet_available_balance_kobo',
                'wallets.ledger_balance_kobo as wallet_ledger_balance_kobo',
                'vtu_orders.reference as order_reference',
                'vtu_orders.service as order_service',
                'vtu_orders.network as order_network',
                'vtu_orders.recipient as order_recipient',
                'vtu_orders.status as order_status',
                'vtu_orders.metadata as order_metadata',
                'vtu_orders.completed_at as order_completed_at',
            ])
            ->first();

        if ($row === null) {
            return response()->json([
                'success' => false,
                'message' => 'Transaction record not found.',
            ], 404);
        }

        $payload = $this->serializeTransactionRow($row);
        $payload['wallet'] = $row->getAttribute('wallet_currency') !== null
            ? [
                'id' => (string) $row->wallet_id,
                'currency' => (string) $row->getAttribute('wallet_currency'),
                'status' => (string) $row->getAttribute('wallet_status'),
                'available_balance_kobo' => (int) ($row->getAttribute('wallet_available_balance_kobo') ?? 0),
                'ledger_balance_kobo' => (int) ($row->getAttribute('wallet_ledger_balance_kobo') ?? 0),
            ]
            : null;

        return response()->json([
            'success' => true,
            'message' => 'Transaction details retrieved successfully.',
            'data' => [
                'transaction' => $payload,
            ],
        ]);
    }

    /**
     * POST /api/v1/admin/transactions/{id}/reverse
     *
     * Super Admin manual reversal for a pending/processing VTU debit that was not delivered.
     * Uses WalletLedgerService::refundFailedVtuOrder() atomically and records an AuditLog entry.
     */
    public function reverse(
        Request $request,
        string $id,
        WalletLedgerService $walletLedgerService
    ): JsonResponse {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid transaction identifier format.',
            ], 422);
        }

        $validated = $request->validate([
            'reason' => ['required', 'string', 'min:3', 'max:255'],
        ]);

        $tx = WalletTransaction::query()->where('id', $id)->first();
        if ($tx === null) {
            return response()->json([
                'success' => false,
                'message' => 'Transaction record not found.',
            ], 404);
        }

        if (strtolower((string) $tx->direction) !== 'debit' || $tx->related_order_id === null) {
            return response()->json([
                'success' => false,
                'message' => 'Only pending VTU debit orders can be reversed here.',
            ], 422);
        }

        $order = VtuOrder::query()->where('id', $tx->related_order_id)->first();
        if ($order === null) {
            return response()->json([
                'success' => false,
                'message' => 'Linked VTU order not found.',
            ], 404);
        }

        if ($order->status === VtuOrder::STATUS_REVERSED) {
            return response()->json([
                'success' => false,
                'message' => 'This VTU order has already been refunded.',
            ], 409);
        }

        if ($order->status === VtuOrder::STATUS_SUCCESSFUL) {
            return response()->json([
                'success' => false,
                'message' => 'Completed VTU orders cannot be reversed automatically.',
            ], 422);
        }

        $reason = trim($validated['reason']);

        try {
            $refund = $walletLedgerService->refundFailedVtuOrder(
                orderReference: (string) $order->reference,
                failureReason: $reason,
                sanitizedMetadata: [
                    'manual_admin_reversal' => true,
                    'reversed_by_admin_id' => (string) $request->user()->id,
                    'reason' => $reason,
                ],
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'error_code' => $e->errorCode,
            ], $e->statusCode);
        }

        if (! $refund['already_refunded']) {
            AuditLog::query()->create([
                'actor_user_id' => (string) $request->user()->id,
                'actor_role' => (string) ($request->user()->role ?? 'super_admin'),
                'action' => 'admin.vtu_order.manual_reversed',
                'target_type' => VtuOrder::class,
                'target_id' => (string) $refund['order']->id,
                'metadata' => [
                    'order_reference' => (string) $refund['order']->reference,
                    'reversal_reference' => (string) $refund['reversal_transaction']->reference,
                    'amount_kobo' => (int) $refund['order']->total_charged_kobo,
                    'reason' => $reason,
                ],
                'ip_address' => $request->ip(),
                'user_agent' => Str::limit((string) $request->userAgent(), 255, ''),
            ]);
        }

        return response()->json([
            'success' => true,
            'message' => 'VTU order reversed and customer wallet refunded.',
            'data' => [
                'order_reference' => (string) $refund['order']->reference,
                'order_status' => (string) $refund['order']->status,
                'reversal_reference' => (string) $refund['reversal_transaction']->reference,
                'already_refunded' => (bool) $refund['already_refunded'],
            ],
        ]);
    }

    /**
     * Explicit allowlisted serializer — omits idempotency_key, provider_reference,
     * raw gateway metadata, and sensitive user fields.
     *
     * @return array<string, mixed>
     */
    private function serializeTransactionRow(WalletTransaction $row): array
    {
        $hasOrder = $row->related_order_id !== null && $row->getAttribute('order_reference') !== null;
        $orderStatus = $row->getAttribute('order_status');
        $effectiveStatus = (
            strtolower((string) $row->direction) === 'debit'
            && $hasOrder
            && is_string($orderStatus)
            && trim($orderStatus) !== ''
        )
            ? trim($orderStatus)
            : (string) $row->status;

        $orderMetaRaw = $row->getAttribute('order_metadata');
        $orderMeta = [];
        if (is_array($orderMetaRaw)) {
            $orderMeta = $orderMetaRaw;
        } elseif (is_string($orderMetaRaw) && trim($orderMetaRaw) !== '') {
            $decodedMeta = json_decode($orderMetaRaw, true);
            if (is_array($decodedMeta)) {
                $orderMeta = $decodedMeta;
            }
        }

        $pendingReason = null;
        foreach (['uncertain_reason', 'provider_message', 'failure_reason', 'reason'] as $metaKey) {
            $candidate = $orderMeta[$metaKey] ?? null;
            if (is_string($candidate) && trim($candidate) !== '') {
                $pendingReason = trim($candidate);
                break;
            }
        }

        $providerName = is_string($orderMeta['provider'] ?? null) && trim($orderMeta['provider']) !== ''
            ? trim($orderMeta['provider'])
            : null;
        $providerStatus = is_string($orderMeta['provider_status'] ?? null) && trim($orderMeta['provider_status']) !== ''
            ? trim($orderMeta['provider_status'])
            : null;

        return [
            'id' => (string) $row->id,
            'wallet_id' => (string) $row->wallet_id,
            'user_id' => (string) $row->user_id,
            'reference' => (string) $row->reference,
            'direction' => (string) $row->direction,
            'source' => (string) $row->source,
            'amount_kobo' => (int) $row->amount_kobo,
            'balance_before_kobo' => (int) $row->balance_before_kobo,
            'balance_after_kobo' => (int) $row->balance_after_kobo,
            'status' => $effectiveStatus,
            'description' => $row->description !== null ? (string) $row->description : null,
            'related_order_id' => $row->related_order_id !== null ? (string) $row->related_order_id : null,
            'created_at' => $this->formatIso($row->created_at),
            'customer' => $row->getAttribute('customer_email') !== null
                ? [
                    'id' => (string) $row->user_id,
                    'full_name' => (string) ($row->getAttribute('customer_full_name') ?? ''),
                    'email' => (string) $row->getAttribute('customer_email'),
                    'phone' => $row->getAttribute('customer_phone') !== null
                        ? (string) $row->getAttribute('customer_phone')
                        : null,
                    'role' => (string) ($row->getAttribute('customer_role') ?? ''),
                    'status' => (string) ($row->getAttribute('customer_status') ?? ''),
                ]
                : null,
            'related_order' => $hasOrder
                ? [
                    'id' => (string) $row->related_order_id,
                    'reference' => (string) $row->getAttribute('order_reference'),
                    'service' => (string) ($row->getAttribute('order_service') ?? ''),
                    'network' => $row->getAttribute('order_network') !== null
                        ? (string) $row->getAttribute('order_network')
                        : null,
                    'recipient' => $row->getAttribute('order_recipient') !== null
                        ? (string) $row->getAttribute('order_recipient')
                        : null,
                    'status' => (string) ($row->getAttribute('order_status') ?? ''),
                    'provider' => $providerName,
                    'provider_status' => $providerStatus,
                    'pending_reason' => $pendingReason,
                    'completed_at' => $this->formatIso($row->getAttribute('order_completed_at')),
                ]
                : null,
        ];
    }

    /**
     * @return array{
     *     total: int,
     *     successful: int,
     *     pending: int,
     *     failed: int,
     *     reversed: int,
     *     total_volume_kobo: int,
     *     credit_volume_kobo: int,
     *     debit_volume_kobo: int
     * }
     */
    private function computeSummary(Builder $query): array
    {
        $row = (clone $query)
            ->select([
                DB::raw('COUNT(*) as total_count'),
                DB::raw("SUM(CASE WHEN LOWER(wallet_transactions.status) = 'successful' THEN 1 ELSE 0 END) as successful_count"),
                DB::raw("SUM(CASE WHEN LOWER(wallet_transactions.status) = 'pending' THEN 1 ELSE 0 END) as pending_count"),
                DB::raw("SUM(CASE WHEN LOWER(wallet_transactions.status) = 'failed' THEN 1 ELSE 0 END) as failed_count"),
                DB::raw("SUM(CASE WHEN LOWER(wallet_transactions.status) = 'reversed' THEN 1 ELSE 0 END) as reversed_count"),
                DB::raw('COALESCE(SUM(wallet_transactions.amount_kobo), 0) as total_volume_kobo'),
                DB::raw("COALESCE(SUM(CASE WHEN wallet_transactions.direction = 'credit' THEN wallet_transactions.amount_kobo ELSE 0 END), 0) as credit_volume_kobo"),
                DB::raw("COALESCE(SUM(CASE WHEN wallet_transactions.direction = 'debit' THEN wallet_transactions.amount_kobo ELSE 0 END), 0) as debit_volume_kobo"),
            ])
            ->toBase()
            ->first();

        return [
            'total' => (int) ($row->total_count ?? 0),
            'successful' => (int) ($row->successful_count ?? 0),
            'pending' => (int) ($row->pending_count ?? 0),
            'failed' => (int) ($row->failed_count ?? 0),
            'reversed' => (int) ($row->reversed_count ?? 0),
            'total_volume_kobo' => (int) ($row->total_volume_kobo ?? 0),
            'credit_volume_kobo' => (int) ($row->credit_volume_kobo ?? 0),
            'debit_volume_kobo' => (int) ($row->debit_volume_kobo ?? 0),
        ];
    }

    private function resolvePerPage(Request $request): int
    {
        $raw = (int) $request->query('per_page', self::DEFAULT_PER_PAGE);
        if ($raw <= 0) {
            return self::DEFAULT_PER_PAGE;
        }

        return min($raw, self::MAX_PER_PAGE);
    }

    private function resolveSearch(Request $request): string
    {
        $raw = $request->query('search') ?? $request->query('q') ?? '';
        if (! is_string($raw)) {
            return '';
        }

        return strtolower(trim($raw));
    }

    private function normalizeStatusFilter(mixed $raw): ?string
    {
        if (! is_string($raw)) {
            return null;
        }

        $trimmed = trim($raw);
        if ($trimmed === '' || strtolower($trimmed) === 'all') {
            return null;
        }

        return match (strtolower($trimmed)) {
            'successful' => WalletTransaction::STATUS_SUCCESSFUL,
            'pending' => WalletTransaction::STATUS_PENDING,
            'failed' => WalletTransaction::STATUS_FAILED,
            'reversed' => WalletTransaction::STATUS_REVERSED,
            default => $trimmed,
        };
    }

    private function normalizeDirectionFilter(mixed $raw): ?string
    {
        if (! is_string($raw)) {
            return null;
        }

        $lower = strtolower(trim($raw));
        if ($lower === 'credit' || $lower === 'debit') {
            return $lower;
        }

        return null;
    }

    /**
     * @return list<string>|null
     */
    private function resolveSourceFilters(mixed $raw): ?array
    {
        if (! is_string($raw)) {
            return null;
        }

        $lower = strtolower(trim($raw));
        if ($lower === '' || $lower === 'all') {
            return null;
        }

        if (isset(self::TYPE_SOURCE_MAP[$lower])) {
            return self::TYPE_SOURCE_MAP[$lower];
        }

        $orderMetaRaw = $row->getAttribute('order_metadata');
        $orderMeta = [];
        if (is_array($orderMetaRaw)) {
            $orderMeta = $orderMetaRaw;
        } elseif (is_string($orderMetaRaw) && trim($orderMetaRaw) !== '') {
            $decodedMeta = json_decode($orderMetaRaw, true);
            if (is_array($decodedMeta)) {
                $orderMeta = $decodedMeta;
            }
        }

        $pendingReason = null;
        foreach (['uncertain_reason', 'provider_message', 'failure_reason', 'reason'] as $metaKey) {
            $candidate = $orderMeta[$metaKey] ?? null;
            if (is_string($candidate) && trim($candidate) !== '') {
                $pendingReason = trim($candidate);
                break;
            }
        }

        $providerName = is_string($orderMeta['provider'] ?? null) && trim($orderMeta['provider']) !== ''
            ? trim($orderMeta['provider'])
            : null;
        $providerStatus = is_string($orderMeta['provider_status'] ?? null) && trim($orderMeta['provider_status']) !== ''
            ? trim($orderMeta['provider_status'])
            : null;

        return [$lower];
    }

    private function escapeLike(string $value): string
    {
        return str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $value);
    }

    private function formatIso(mixed $value): ?string
    {
        if ($value === null) {
            return null;
        }

        if ($value instanceof Carbon || $value instanceof \DateTimeInterface) {
            return Carbon::instance($value)->toIso8601String();
        }

        if (is_string($value) && trim($value) !== '') {
            return Carbon::parse($value)->toIso8601String();
        }

        return null;
    }
}
