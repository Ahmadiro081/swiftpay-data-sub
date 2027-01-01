<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\Withdrawal;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Read-only withdrawal request monitoring and review controller.
 *
 * Processing (payout approval/rejection, wallet fund reservation/locking, and bank
 * disbursement) is intentionally disabled because the backend does not yet provide
 * a wallet fund-reservation and payout disbursement workflow.
 */
class AdminWithdrawalController extends Controller
{
    private const DEFAULT_PER_PAGE = 20;
    private const MAX_PER_PAGE = 100;

    private const PAYOUT_BLOCKER_MESSAGE = 'Withdrawal processing is disabled: no wallet fund-reservation/release or bank payout disbursement workflow exists yet in WalletLedgerService.';

    /**
     * GET /api/v1/admin/withdrawals
     *
     * Read-only paginated withdrawal request queue for authenticated administrators.
     */
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'from_date' => ['nullable', 'date_format:Y-m-d'],
            'to_date' => ['nullable', 'date_format:Y-m-d'],
        ]);

        $fromDateRaw = $validated['from_date'] ?? null;
        $toDateRaw = $validated['to_date'] ?? null;

        if ($fromDateRaw !== null && $toDateRaw !== null && $fromDateRaw > $toDateRaw) {
            return response()->json([
                'success' => false,
                'message' => 'The start date cannot be later than the end date.',
            ], 422);
        }

        $perPage = $this->resolvePerPage($request);
        $search = $this->resolveSearch($request);
        $statusFilter = $this->resolveStringFilter($request->query('status'));

        $query = Withdrawal::query()
            ->leftJoin('users as owners', 'owners.id', '=', 'withdrawals.user_id')
            ->leftJoin('users as reviewers', 'reviewers.id', '=', 'withdrawals.reviewed_by')
            ->leftJoin('wallets', 'wallets.id', '=', 'withdrawals.wallet_id')
            ->select([
                'withdrawals.id',
                'withdrawals.reference',
                'withdrawals.user_id',
                'withdrawals.wallet_id',
                'withdrawals.amount_kobo',
                'withdrawals.fee_kobo',
                'withdrawals.bank_name',
                'withdrawals.account_number',
                'withdrawals.account_name',
                'withdrawals.status',
                'withdrawals.reviewed_by',
                'withdrawals.review_reason',
                'withdrawals.processed_at',
                'withdrawals.created_at',
                'owners.full_name as customer_full_name',
                'owners.email as customer_email',
                'owners.phone as customer_phone',
                'owners.role as customer_role',
                'owners.status as customer_status',
                'reviewers.full_name as reviewer_full_name',
                'reviewers.email as reviewer_email',
                'wallets.currency as wallet_currency',
                'wallets.status as wallet_status',
                'wallets.available_balance_kobo as wallet_available_balance_kobo',
                'wallets.ledger_balance_kobo as wallet_ledger_balance_kobo',
                'wallets.locked_balance_kobo as wallet_locked_balance_kobo',
            ]);

        if ($statusFilter !== null) {
            $query->whereRaw('LOWER(withdrawals.status) = ?', [strtolower($statusFilter)]);
        }

        if ($fromDateRaw !== null) {
            $query->where(
                'withdrawals.created_at',
                '>=',
                Carbon::createFromFormat('Y-m-d', $fromDateRaw)->startOfDay()
            );
        }

        if ($toDateRaw !== null) {
            $query->where(
                'withdrawals.created_at',
                '<=',
                Carbon::createFromFormat('Y-m-d', $toDateRaw)->endOfDay()
            );
        }

        if ($search !== '') {
            $like = '%' . $this->escapeLike($search) . '%';
            $query->where(function (Builder $q) use ($like): void {
                $q->whereRaw("LOWER(withdrawals.reference) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(withdrawals.id, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(withdrawals.bank_name, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(withdrawals.account_name, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(owners.full_name, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(owners.email, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(owners.phone, '')) LIKE ? ESCAPE '!'", [$like]);
            });
        }

        $summary = $this->computeSummary(clone $query);

        $paginator = $query
            ->orderByDesc('withdrawals.created_at')
            ->paginate($perPage);

        $items = array_map(
            fn (Withdrawal $row): array => $this->serializeWithdrawalRow($row),
            $paginator->items()
        );

        return response()->json([
            'success' => true,
            'message' => 'Withdrawals retrieved successfully (monitoring mode).',
            'data' => [
                'items' => $items,
                'summary' => $summary,
                'payout_workflow' => [
                    'enabled' => false,
                    'mode' => 'monitoring_only',
                    'blocker' => self::PAYOUT_BLOCKER_MESSAGE,
                ],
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
     * GET /api/v1/admin/withdrawals/{id}
     *
     * Read-only withdrawal request detail view.
     */
    public function show(string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid withdrawal identifier format.',
            ], 422);
        }

        $row = Withdrawal::query()
            ->leftJoin('users as owners', 'owners.id', '=', 'withdrawals.user_id')
            ->leftJoin('users as reviewers', 'reviewers.id', '=', 'withdrawals.reviewed_by')
            ->leftJoin('wallets', 'wallets.id', '=', 'withdrawals.wallet_id')
            ->where('withdrawals.id', $id)
            ->select([
                'withdrawals.id',
                'withdrawals.reference',
                'withdrawals.user_id',
                'withdrawals.wallet_id',
                'withdrawals.amount_kobo',
                'withdrawals.fee_kobo',
                'withdrawals.bank_name',
                'withdrawals.account_number',
                'withdrawals.account_name',
                'withdrawals.status',
                'withdrawals.reviewed_by',
                'withdrawals.review_reason',
                'withdrawals.processed_at',
                'withdrawals.created_at',
                'owners.full_name as customer_full_name',
                'owners.email as customer_email',
                'owners.phone as customer_phone',
                'owners.role as customer_role',
                'owners.status as customer_status',
                'reviewers.full_name as reviewer_full_name',
                'reviewers.email as reviewer_email',
                'wallets.currency as wallet_currency',
                'wallets.status as wallet_status',
                'wallets.available_balance_kobo as wallet_available_balance_kobo',
                'wallets.ledger_balance_kobo as wallet_ledger_balance_kobo',
                'wallets.locked_balance_kobo as wallet_locked_balance_kobo',
            ])
            ->first();

        if ($row === null) {
            return response()->json([
                'success' => false,
                'message' => 'Withdrawal record not found.',
            ], 404);
        }

        return response()->json([
            'success' => true,
            'message' => 'Withdrawal details retrieved successfully (monitoring mode).',
            'data' => [
                'withdrawal' => $this->serializeWithdrawalRow($row),
                'payout_workflow' => [
                    'enabled' => false,
                    'mode' => 'monitoring_only',
                    'blocker' => self::PAYOUT_BLOCKER_MESSAGE,
                ],
            ],
        ]);
    }

    /**
     * Explicit allowlisted serializer — masks bank account numbers and omits idempotency keys.
     *
     * @return array<string, mixed>
     */
    private function serializeWithdrawalRow(Withdrawal $row): array
    {
        return [
            'id' => (string) $row->id,
            'reference' => (string) $row->reference,
            'user_id' => (string) $row->user_id,
            'wallet_id' => (string) $row->wallet_id,
            'amount_kobo' => (int) $row->amount_kobo,
            'fee_kobo' => (int) $row->fee_kobo,
            'bank_name' => $row->bank_name !== null ? (string) $row->bank_name : null,
            'account_number_masked' => $this->maskAccountNumber($row->account_number),
            'account_name' => $row->account_name !== null ? (string) $row->account_name : null,
            'status' => (string) $row->status,
            'review_reason' => $row->review_reason !== null ? (string) $row->review_reason : null,
            'reviewed_by' => $row->reviewed_by !== null
                ? [
                    'id' => (string) $row->reviewed_by,
                    'full_name' => (string) ($row->getAttribute('reviewer_full_name') ?? ''),
                    'email' => (string) ($row->getAttribute('reviewer_email') ?? ''),
                ]
                : null,
            'processed_at' => $this->formatIso($row->processed_at),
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
            'wallet' => $row->getAttribute('wallet_currency') !== null
                ? [
                    'id' => (string) $row->wallet_id,
                    'currency' => (string) $row->getAttribute('wallet_currency'),
                    'status' => (string) $row->getAttribute('wallet_status'),
                    'available_balance_kobo' => (int) ($row->getAttribute('wallet_available_balance_kobo') ?? 0),
                    'ledger_balance_kobo' => (int) ($row->getAttribute('wallet_ledger_balance_kobo') ?? 0),
                    'locked_balance_kobo' => (int) ($row->getAttribute('wallet_locked_balance_kobo') ?? 0),
                ]
                : null,
        ];
    }

    /**
     * @return array{
     *     total: int,
     *     pending: int,
     *     approved: int,
     *     rejected: int,
     *     pending_volume_kobo: int,
     *     approved_volume_kobo: int
     * }
     */
    private function computeSummary(Builder $query): array
    {
        $row = (clone $query)
            ->select([
                DB::raw('COUNT(*) as total_count'),
                DB::raw("SUM(CASE WHEN LOWER(withdrawals.status) = 'pending' THEN 1 ELSE 0 END) as pending_count"),
                DB::raw("SUM(CASE WHEN LOWER(withdrawals.status) = 'approved' THEN 1 ELSE 0 END) as approved_count"),
                DB::raw("SUM(CASE WHEN LOWER(withdrawals.status) = 'rejected' THEN 1 ELSE 0 END) as rejected_count"),
                DB::raw("COALESCE(SUM(CASE WHEN LOWER(withdrawals.status) = 'pending' THEN withdrawals.amount_kobo ELSE 0 END), 0) as pending_volume_kobo"),
                DB::raw("COALESCE(SUM(CASE WHEN LOWER(withdrawals.status) = 'approved' THEN withdrawals.amount_kobo ELSE 0 END), 0) as approved_volume_kobo"),
            ])
            ->toBase()
            ->first();

        return [
            'total' => (int) ($row->total_count ?? 0),
            'pending' => (int) ($row->pending_count ?? 0),
            'approved' => (int) ($row->approved_count ?? 0),
            'rejected' => (int) ($row->rejected_count ?? 0),
            'pending_volume_kobo' => (int) ($row->pending_volume_kobo ?? 0),
            'approved_volume_kobo' => (int) ($row->approved_volume_kobo ?? 0),
        ];
    }

    private function maskAccountNumber(?string $accountNumber): ?string
    {
        if ($accountNumber === null) {
            return null;
        }

        $digits = preg_replace('/\s+/', '', trim($accountNumber)) ?? '';
        if ($digits === '') {
            return null;
        }

        $len = strlen($digits);
        if ($len <= 4) {
            return str_repeat('*', $len);
        }

        return str_repeat('*', $len - 4) . substr($digits, -4);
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

    private function resolveStringFilter(mixed $raw): ?string
    {
        if (! is_string($raw)) {
            return null;
        }

        $trimmed = trim($raw);
        if ($trimmed === '' || strtolower($trimmed) === 'all') {
            return null;
        }

        return $trimmed;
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
