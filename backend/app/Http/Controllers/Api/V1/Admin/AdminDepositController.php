<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Exceptions\PaymentGatewayException;
use App\Exceptions\WalletSettlementException;
use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Deposit;
use App\Models\Payment;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Services\WalletLedgerService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class AdminDepositController extends Controller
{
    private const DEFAULT_PER_PAGE = 20;
    private const MAX_PER_PAGE = 100;

    public function __construct(
        private readonly WalletLedgerService $walletLedgerService,
    ) {}

    /**
     * GET /api/v1/admin/deposits
     *
     * Read-only paginated deposit queue for authenticated administrators.
     * Supports search (customer name/email/phone, deposit reference, gateway/payment reference)
     * and filters for status (including reconciliation_required), channel, and date range.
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
        $channelFilter = $this->normalizeChannelFilter(
            $request->query('channel') ?? $request->query('method') ?? $request->query('payment_method')
        );

        $latestPaymentsSubquery = Payment::query()
            ->select([
                'deposit_id',
                DB::raw('MAX(created_at) as latest_created_at'),
            ])
            ->whereNotNull('deposit_id')
            ->groupBy('deposit_id');

        $query = Deposit::query()
            ->leftJoin('users', 'users.id', '=', 'deposits.user_id')
            ->leftJoinSub($latestPaymentsSubquery, 'lp', function ($join): void {
                $join->on('lp.deposit_id', '=', 'deposits.id');
            })
            ->leftJoin('payments', function ($join): void {
                $join->on('payments.deposit_id', '=', 'deposits.id')
                    ->on('payments.created_at', '=', 'lp.latest_created_at');
            })
            ->select([
                'deposits.id',
                'deposits.reference',
                'deposits.user_id',
                'deposits.wallet_id',
                'deposits.amount_kobo',
                'deposits.fee_kobo',
                'deposits.net_amount_kobo',
                'deposits.channel',
                'deposits.status',
                'deposits.gateway_reference',
                'deposits.note',
                'deposits.verified_at',
                'deposits.created_at',
                'users.full_name as customer_full_name',
                'users.email as customer_email',
                'users.phone as customer_phone',
                'users.role as customer_role',
                'users.status as customer_status',
                'payments.id as payment_id',
                'payments.reference as payment_reference',
                'payments.gateway as payment_gateway',
                'payments.currency as payment_currency',
                'payments.channel as payment_channel',
                'payments.status as payment_status',
                'payments.paid_at as payment_paid_at',
            ]);

        $minAgeSeconds = max(0, (int) config('operations.reconciliation.paystack_min_age_seconds', 120));
        $reconciliationCutoff = now()->subSeconds($minAgeSeconds);

        if ($statusFilter !== null) {
            $normalizedStatus = strtolower($statusFilter);
            if ($normalizedStatus === 'reconciliation_required') {
                $query->whereRaw('LOWER(deposits.status) = ?', [Deposit::STATUS_PENDING])
                    ->where('deposits.channel', Deposit::CHANNEL_PAYSTACK)
                    ->where(function (Builder $q) use ($reconciliationCutoff): void {
                        $q->whereRaw('LOWER(COALESCE(payments.status, \'\')) = ?', [Payment::STATUS_SUCCESS])
                            ->orWhere(function (Builder $sub) use ($reconciliationCutoff): void {
                                $sub->whereNotIn(DB::raw('LOWER(COALESCE(payments.status, \'\'))'), [
                                    Payment::STATUS_FAILED,
                                    Payment::STATUS_ABANDONED,
                                ])->where('deposits.created_at', '<=', $reconciliationCutoff);
                            });
                    });
            } elseif ($normalizedStatus === 'successful' || $normalizedStatus === 'approved') {
                $query->whereRaw('LOWER(deposits.status) = ?', [Deposit::STATUS_APPROVED]);
            } elseif ($normalizedStatus === 'failed') {
                $query->where(function (Builder $q): void {
                    $q->whereIn(DB::raw('LOWER(deposits.status)'), [
                        Deposit::STATUS_REJECTED,
                        Deposit::STATUS_EXPIRED,
                    ])->orWhere(function (Builder $sub): void {
                        $sub->whereRaw('LOWER(deposits.status) = ?', [Deposit::STATUS_PENDING])
                            ->whereIn(DB::raw('LOWER(COALESCE(payments.status, \'\'))'), [
                                Payment::STATUS_FAILED,
                                Payment::STATUS_ABANDONED,
                            ]);
                    });
                });
            } else {
                $query->whereRaw('LOWER(deposits.status) = ?', [$normalizedStatus]);
            }
        }

        if ($channelFilter !== null) {
            $query->whereRaw('LOWER(deposits.channel) = ?', [strtolower($channelFilter)]);
        }

        if ($fromDateRaw !== null) {
            $query->where(
                'deposits.created_at',
                '>=',
                Carbon::createFromFormat('Y-m-d', $fromDateRaw)->startOfDay()
            );
        }

        if ($toDateRaw !== null) {
            $query->where(
                'deposits.created_at',
                '<=',
                Carbon::createFromFormat('Y-m-d', $toDateRaw)->endOfDay()
            );
        }

        if ($search !== '') {
            $like = '%' . $this->escapeLike($search) . '%';
            $query->where(function (Builder $q) use ($like): void {
                $q->whereRaw("LOWER(deposits.reference) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(deposits.gateway_reference, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(payments.reference, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(users.full_name, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(users.email, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(users.phone, '')) LIKE ? ESCAPE '!'", [$like]);
            });
        }

        $summary = $this->computeSummary(clone $query, $reconciliationCutoff);

        $paginator = $query
            ->orderByDesc('deposits.created_at')
            ->paginate($perPage);

        $items = array_map(
            fn (Deposit $row): array => $this->serializeDepositRow($row, $reconciliationCutoff),
            $paginator->items()
        );

        return response()->json([
            'success' => true,
            'message' => 'Deposits retrieved successfully.',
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
     * GET /api/v1/admin/deposits/{id}
     *
     * Read-only deposit detail with linked customer, payment, and settled wallet transaction.
     * Never exposes payment access_code, authorization_url, raw gateway_payload, or idempotency_key.
     */
    public function show(string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid deposit identifier format.',
            ], 422);
        }

        $row = Deposit::query()
            ->leftJoin('users', 'users.id', '=', 'deposits.user_id')
            ->leftJoin('wallets', 'wallets.id', '=', 'deposits.wallet_id')
            ->where('deposits.id', $id)
            ->select([
                'deposits.id',
                'deposits.reference',
                'deposits.user_id',
                'deposits.wallet_id',
                'deposits.amount_kobo',
                'deposits.fee_kobo',
                'deposits.net_amount_kobo',
                'deposits.channel',
                'deposits.status',
                'deposits.gateway_reference',
                'deposits.note',
                'deposits.verified_at',
                'deposits.created_at',
                'users.full_name as customer_full_name',
                'users.email as customer_email',
                'users.phone as customer_phone',
                'users.role as customer_role',
                'users.status as customer_status',
                'wallets.currency as wallet_currency',
                'wallets.status as wallet_status',
                'wallets.available_balance_kobo as wallet_available_balance_kobo',
                'wallets.ledger_balance_kobo as wallet_ledger_balance_kobo',
            ])
            ->first();

        if ($row === null) {
            return response()->json([
                'success' => false,
                'message' => 'Deposit record not found.',
            ], 404);
        }

        $payment = Payment::query()
            ->where('deposit_id', $row->id)
            ->orderByDesc('created_at')
            ->first();

        if ($payment !== null) {
            $row->setAttribute('payment_id', $payment->id);
            $row->setAttribute('payment_reference', $payment->reference);
            $row->setAttribute('payment_gateway', $payment->gateway);
            $row->setAttribute('payment_currency', $payment->currency);
            $row->setAttribute('payment_channel', $payment->channel);
            $row->setAttribute('payment_status', $payment->status);
            $row->setAttribute('payment_paid_at', $payment->paid_at);
        }

        $minAgeSeconds = max(0, (int) config('operations.reconciliation.paystack_min_age_seconds', 120));
        $reconciliationCutoff = now()->subSeconds($minAgeSeconds);

        $txRefCandidates = array_values(array_filter(array_unique([
            $payment?->reference,
            $row->gateway_reference,
            $row->reference,
        ])));

        $walletTx = $txRefCandidates !== []
            ? WalletTransaction::query()
                ->where('user_id', $row->user_id)
                ->whereIn('reference', $txRefCandidates)
                ->first()
            : null;

        $payload = $this->serializeDepositRow($row, $reconciliationCutoff);
        $payload['wallet'] = $row->getAttribute('wallet_currency') !== null
            ? [
                'id' => (string) $row->wallet_id,
                'currency' => (string) $row->getAttribute('wallet_currency'),
                'status' => (string) $row->getAttribute('wallet_status'),
                'available_balance_kobo' => (int) ($row->getAttribute('wallet_available_balance_kobo') ?? 0),
                'ledger_balance_kobo' => (int) ($row->getAttribute('wallet_ledger_balance_kobo') ?? 0),
            ]
            : null;
        $payload['wallet_transaction'] = $walletTx !== null
            ? [
                'id' => (string) $walletTx->id,
                'reference' => (string) $walletTx->reference,
                'direction' => (string) $walletTx->direction,
                'source' => (string) $walletTx->source,
                'amount_kobo' => (int) $walletTx->amount_kobo,
                'balance_before_kobo' => (int) $walletTx->balance_before_kobo,
                'balance_after_kobo' => (int) $walletTx->balance_after_kobo,
                'status' => (string) $walletTx->status,
                'created_at' => $this->formatIso($walletTx->created_at),
            ]
            : null;

        return response()->json([
            'success' => true,
            'message' => 'Deposit details retrieved successfully.',
            'data' => [
                'deposit' => $payload,
            ],
        ]);
    }

    /**
     * POST /api/v1/admin/deposits/{id}/reconcile
     *
     * Reconcile a Paystack deposit strictly via server-side Paystack gateway verification
     * and WalletLedgerService::verifyAndSettlePaystackDeposit().
     * Never allows crediting unverified payments or non-Paystack channels.
     */
    public function reconcile(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid deposit identifier format.',
            ], 422);
        }

        $validated = $request->validate([
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        $actor = $request->user();
        if ($actor === null || ! in_array(strtolower(trim((string) $actor->role)), ['admin', 'super_admin'], true)) {
            return response()->json([
                'success' => false,
                'message' => 'Administrator privileges are required to access this resource.',
                'reason' => 'admin_role_required',
            ], 403);
        }

        $deposit = Deposit::query()->find($id);
        if ($deposit === null) {
            return response()->json([
                'success' => false,
                'message' => 'Deposit record not found.',
            ], 404);
        }

        if ($deposit->channel !== Deposit::CHANNEL_PAYSTACK) {
            return response()->json([
                'success' => false,
                'message' => 'Only Paystack deposits can be verified and settled through this reconciliation endpoint.',
                'reason' => 'unsupported_reconciliation_channel',
            ], 422);
        }

        if (in_array(strtolower(trim((string) $deposit->status)), [Deposit::STATUS_REJECTED, Deposit::STATUS_EXPIRED], true)) {
            return response()->json([
                'success' => false,
                'message' => 'Rejected or expired deposits are not eligible for reconciliation.',
                'reason' => 'ineligible_deposit_status',
            ], 422);
        }

        $payment = Payment::query()
            ->where('deposit_id', $deposit->id)
            ->orderByDesc('created_at')
            ->first();

        if ($payment === null && $deposit->gateway_reference !== null) {
            $payment = Payment::query()
                ->where('reference', $deposit->gateway_reference)
                ->first();
        }

        if ($payment === null) {
            return response()->json([
                'success' => false,
                'message' => 'No linked Paystack payment record exists for this deposit.',
                'reason' => 'payment_not_found',
            ], 422);
        }

        $previousDepositStatus = (string) $deposit->status;
        $previousPaymentStatus = (string) $payment->status;

        $cleanReason = isset($validated['reason']) ? trim((string) $validated['reason']) : null;
        if ($cleanReason === '') {
            $cleanReason = null;
        }

        try {
            $result = $this->walletLedgerService->verifyAndSettlePaystackDeposit(
                reference: $payment->reference,
                expectedUserId: (string) $deposit->user_id,
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        } catch (PaymentGatewayException $e) {
            $status = $e->httpStatus === null ? 503 : 502;

            return response()->json([
                'success' => false,
                'message' => 'Unable to verify payment with Paystack right now. Wallet was not credited.',
                'reason' => 'gateway_verification_unavailable',
            ], $status);
        }

        $settledDeposit = $result['deposit'];
        $settledPayment = $result['payment'];
        $wallet = $result['wallet'];
        $transaction = $result['transaction'];

        $auditLogged = false;
        if ($result['settled']) {
            AuditLog::create([
                'actor_id' => $actor->id,
                'action' => 'admin.deposit.reconciled',
                'entity_type' => 'deposit',
                'entity_id' => $settledDeposit->id,
                'old_values' => [
                    'deposit_status' => $previousDepositStatus,
                    'payment_status' => $previousPaymentStatus,
                ],
                'new_values' => array_filter([
                    'deposit_status' => (string) $settledDeposit->status,
                    'payment_status' => (string) $settledPayment->status,
                    'payment_reference' => (string) $settledPayment->reference,
                    'transaction_reference' => (string) $transaction->reference,
                    'net_amount_kobo' => (int) $settledDeposit->net_amount_kobo,
                    'reason' => $cleanReason,
                ], static fn (mixed $v): bool => $v !== null && $v !== ''),
                'ip_address' => $request->ip(),
                'user_agent' => $this->truncateUserAgent($request->userAgent()),
            ]);
            $auditLogged = true;
        }

        return response()->json([
            'success' => true,
            'message' => $result['already_settled']
                ? 'Deposit was already verified and settled.'
                : 'Payment verified with Paystack and wallet credited successfully.',
            'data' => [
                'settled' => $result['settled'],
                'already_settled' => $result['already_settled'],
                'audit_logged' => $auditLogged,
                'deposit_id' => (string) $settledDeposit->id,
                'deposit_reference' => (string) $settledDeposit->reference,
                'deposit_status' => (string) $settledDeposit->status,
                'payment_reference' => (string) $settledPayment->reference,
                'payment_status' => (string) $settledPayment->status,
                'transaction_reference' => (string) $transaction->reference,
                'wallet' => [
                    'currency' => (string) $wallet->currency,
                    'available_balance_kobo' => (int) $wallet->available_balance_kobo,
                    'ledger_balance_kobo' => (int) $wallet->ledger_balance_kobo,
                    'locked_balance_kobo' => (int) $wallet->locked_balance_kobo,
                    'status' => (string) $wallet->status,
                ],
            ],
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function serializeDepositRow(Deposit $row, Carbon $reconciliationCutoff): array
    {
        $paymentReference = $row->getAttribute('payment_reference');
        $paymentStatus = $row->getAttribute('payment_status');
        $reconciliationState = $this->deriveReconciliationState($row, $paymentStatus, $reconciliationCutoff);

        $canReconcile = strtolower((string) $row->status) === Deposit::STATUS_PENDING
            && $row->channel === Deposit::CHANNEL_PAYSTACK
            && $paymentReference !== null;

        return [
            'id' => (string) $row->id,
            'reference' => (string) $row->reference,
            'user_id' => (string) $row->user_id,
            'wallet_id' => (string) $row->wallet_id,
            'amount_kobo' => (int) $row->amount_kobo,
            'fee_kobo' => (int) $row->fee_kobo,
            'net_amount_kobo' => (int) $row->net_amount_kobo,
            'channel' => (string) $row->channel,
            'status' => (string) $row->status,
            'reconciliation_state' => $reconciliationState,
            'can_reconcile' => $canReconcile,
            'gateway_reference' => $row->gateway_reference !== null ? (string) $row->gateway_reference : null,
            'note' => $row->note !== null ? (string) $row->note : null,
            'verified_at' => $this->formatIso($row->verified_at),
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
            'payment' => $paymentReference !== null
                ? [
                    'id' => (string) $row->getAttribute('payment_id'),
                    'reference' => (string) $paymentReference,
                    'gateway' => (string) ($row->getAttribute('payment_gateway') ?? 'paystack'),
                    'currency' => (string) ($row->getAttribute('payment_currency') ?? 'NGN'),
                    'channel' => $row->getAttribute('payment_channel') !== null
                        ? (string) $row->getAttribute('payment_channel')
                        : null,
                    'status' => (string) ($paymentStatus ?? ''),
                    'paid_at' => $this->formatIso($row->getAttribute('payment_paid_at')),
                ]
                : null,
        ];
    }

    private function deriveReconciliationState(
        Deposit $row,
        mixed $paymentStatus,
        Carbon $reconciliationCutoff,
    ): string {
        $depStatus = strtolower(trim((string) $row->status));
        $payStatus = strtolower(trim((string) ($paymentStatus ?? '')));

        if ($depStatus === Deposit::STATUS_APPROVED) {
            return 'successful';
        }

        if (in_array($depStatus, [Deposit::STATUS_REJECTED, Deposit::STATUS_EXPIRED], true)) {
            return 'failed';
        }

        if (in_array($payStatus, [Payment::STATUS_FAILED, Payment::STATUS_ABANDONED], true)) {
            return 'failed';
        }

        if ($row->channel === Deposit::CHANNEL_PAYSTACK) {
            if ($payStatus === Payment::STATUS_SUCCESS) {
                return 'reconciliation_required';
            }
            if ($row->created_at !== null && $row->created_at->lessThanOrEqualTo($reconciliationCutoff)) {
                return 'reconciliation_required';
            }
        }

        return 'pending';
    }

    /**
     * @return array{
     *     total: int,
     *     pending: int,
     *     approved: int,
     *     rejected: int,
     *     expired: int,
     *     reconciliation_required: int,
     *     approved_volume_kobo: int,
     *     pending_volume_kobo: int
     * }
     */
    private function computeSummary(Builder $query, Carbon $reconciliationCutoff): array
    {
        $cutoffStr = $reconciliationCutoff->toDateTimeString();

        $row = (clone $query)
            ->select([
                DB::raw('COUNT(*) as total_count'),
                DB::raw("SUM(CASE WHEN LOWER(deposits.status) = 'pending' THEN 1 ELSE 0 END) as pending_count"),
                DB::raw("SUM(CASE WHEN LOWER(deposits.status) = 'approved' THEN 1 ELSE 0 END) as approved_count"),
                DB::raw("SUM(CASE WHEN LOWER(deposits.status) = 'rejected' THEN 1 ELSE 0 END) as rejected_count"),
                DB::raw("SUM(CASE WHEN LOWER(deposits.status) = 'expired' THEN 1 ELSE 0 END) as expired_count"),
                DB::raw(
                    "SUM(CASE WHEN LOWER(deposits.status) = 'pending' AND deposits.channel = 'paystack' AND ("
                    . "LOWER(COALESCE(payments.status, '')) = 'success' OR ("
                    . "LOWER(COALESCE(payments.status, '')) NOT IN ('failed', 'abandoned') AND deposits.created_at <= ?"
                    . ')) THEN 1 ELSE 0 END) as reconciliation_required_count'
                ),
                DB::raw("COALESCE(SUM(CASE WHEN LOWER(deposits.status) = 'approved' THEN deposits.net_amount_kobo ELSE 0 END), 0) as approved_volume_kobo"),
                DB::raw("COALESCE(SUM(CASE WHEN LOWER(deposits.status) = 'pending' THEN deposits.amount_kobo ELSE 0 END), 0) as pending_volume_kobo"),
            ])
            ->addBinding($cutoffStr, 'select')
            ->toBase()
            ->first();

        return [
            'total' => (int) ($row->total_count ?? 0),
            'pending' => (int) ($row->pending_count ?? 0),
            'approved' => (int) ($row->approved_count ?? 0),
            'rejected' => (int) ($row->rejected_count ?? 0),
            'expired' => (int) ($row->expired_count ?? 0),
            'reconciliation_required' => (int) ($row->reconciliation_required_count ?? 0),
            'approved_volume_kobo' => (int) ($row->approved_volume_kobo ?? 0),
            'pending_volume_kobo' => (int) ($row->pending_volume_kobo ?? 0),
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

    private function normalizeChannelFilter(mixed $raw): ?string
    {
        $clean = $this->resolveStringFilter($raw);
        if ($clean === null) {
            return null;
        }

        return match (strtolower($clean)) {
            'paystack' => Deposit::CHANNEL_PAYSTACK,
            'bank transfer', 'bank_transfer', 'bank' => Deposit::CHANNEL_BANK_TRANSFER,
            default => $clean,
        };
    }

    private function escapeLike(string $value): string
    {
        return str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $value);
    }

    private function truncateUserAgent(?string $userAgent): ?string
    {
        if ($userAgent === null) {
            return null;
        }

        $trimmed = trim($userAgent);
        if ($trimmed === '') {
            return null;
        }

        return substr($trimmed, 0, 500);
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
