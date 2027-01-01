<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\ResellerProfile;
use App\Models\User;
use App\Services\Notifications\NotificationOutboxService;
use App\Models\Wallet;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AdminUserController extends Controller
{
    private const DEFAULT_PER_PAGE = 20;
    private const MAX_PER_PAGE = 100;

    /**
     * GET /api/v1/admin/users
     *
     * Paginated customer directory for authenticated administrators.
     * Defaults strictly to role = 'customer'.
     */
    public function customers(Request $request): JsonResponse
    {
        $perPage = $this->resolvePerPage($request);
        $search = $this->resolveSearch($request);
        $statusFilter = $this->normalizeStatusFilter($request->query('status'));

        $baseQuery = User::query()
            ->where('users.role', 'customer');

        $summary = $this->computeRoleSummary((clone $baseQuery));

        $query = (clone $baseQuery)
            ->leftJoin('wallets', 'wallets.user_id', '=', 'users.id')
            ->select([
                'users.id',
                'users.full_name',
                'users.email',
                'users.phone',
                'users.role',
                'users.status',
                'users.state',
                'users.referral_code',
                'users.email_verified_at',
                'users.kyc_verified_at',
                'users.two_factor_enabled',
                'users.last_login_at',
                'users.created_at',
                'wallets.id as wallet_id',
                'wallets.currency as wallet_currency',
                'wallets.available_balance_kobo as wallet_available_balance_kobo',
                'wallets.ledger_balance_kobo as wallet_ledger_balance_kobo',
                'wallets.locked_balance_kobo as wallet_locked_balance_kobo',
                'wallets.status as wallet_status',
            ]);

        if ($statusFilter !== null) {
            $query->whereRaw('LOWER(users.status) = ?', [strtolower($statusFilter)]);
        }

        if ($search !== '') {
            $like = '%' . $this->escapeLike($search) . '%';
            $query->where(function (Builder $q) use ($like): void {
                $q->whereRaw('LOWER(users.full_name) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(users.email) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(users.phone, \'\')) LIKE ?', [$like]);
            });
        }

        $paginator = $query
            ->orderByDesc('users.created_at')
            ->paginate($perPage);

        $items = array_map(
            fn (User $row): array => $this->serializeCustomerRow($row),
            $paginator->items()
        );

        return response()->json([
            'success' => true,
            'message' => 'Customer directory retrieved successfully.',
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
     * GET /api/v1/admin/resellers
     *
     * Paginated reseller directory for authenticated administrators.
     * Returns role = 'reseller' accounts only, joined with reseller_profiles and wallets.
     */
    public function resellers(Request $request): JsonResponse
    {
        $perPage = $this->resolvePerPage($request);
        $search = $this->resolveSearch($request);
        $statusFilter = $this->normalizeStatusFilter($request->query('status'));
        $tierFilter = $this->resolveStringFilter($request->query('tier') ?? $request->query('reseller_level'));

        $baseQuery = User::query()
            ->where('users.role', 'reseller');

        $summary = $this->computeRoleSummary((clone $baseQuery));

        $query = (clone $baseQuery)
            ->leftJoin('reseller_profiles', 'reseller_profiles.user_id', '=', 'users.id')
            ->leftJoin('wallets', 'wallets.user_id', '=', 'users.id')
            ->select([
                'users.id',
                'users.full_name',
                'users.email',
                'users.phone',
                'users.role',
                'users.status',
                'users.state',
                'users.referral_code',
                'users.email_verified_at',
                'users.kyc_verified_at',
                'users.two_factor_enabled',
                'users.last_login_at',
                'users.created_at',
                'reseller_profiles.id as reseller_profile_id',
                'reseller_profiles.reseller_level as reseller_level',
                'reseller_profiles.business_name as business_name',
                'reseller_profiles.api_access_enabled as api_access_enabled',
                'wallets.id as wallet_id',
                'wallets.currency as wallet_currency',
                'wallets.available_balance_kobo as wallet_available_balance_kobo',
                'wallets.ledger_balance_kobo as wallet_ledger_balance_kobo',
                'wallets.locked_balance_kobo as wallet_locked_balance_kobo',
                'wallets.status as wallet_status',
            ]);

        if ($statusFilter !== null) {
            $query->whereRaw('LOWER(users.status) = ?', [strtolower($statusFilter)]);
        }

        if ($tierFilter !== null) {
            $query->whereRaw('LOWER(COALESCE(reseller_profiles.reseller_level, \'\')) = ?', [strtolower($tierFilter)]);
        }

        if ($search !== '') {
            $like = '%' . $this->escapeLike($search) . '%';
            $query->where(function (Builder $q) use ($like): void {
                $q->whereRaw('LOWER(users.full_name) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(users.email) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(users.phone, \'\')) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(reseller_profiles.business_name, \'\')) LIKE ?', [$like]);
            });
        }

        $paginator = $query
            ->orderByDesc('users.created_at')
            ->paginate($perPage);

        $items = array_map(
            fn (User $row): array => $this->serializeResellerRow($row),
            $paginator->items()
        );

        return response()->json([
            'success' => true,
            'message' => 'Reseller directory retrieved successfully.',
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
     * PATCH /api/v1/admin/users/{id}/status
     *
     * Activate or suspend a customer or reseller account with strict self/admin
     * protection, token revocation on suspension, and mandatory audit logging.
     */
    public function updateStatus(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid user identifier format.',
            ], 422);
        }

        $validated = $request->validate([
            'status' => ['required', 'string', Rule::in(['Active', 'Suspended'])],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);

        $actor = $request->user();
        $actorRole = strtolower(trim((string) ($actor?->role ?? '')));
        if (! in_array($actorRole, ['admin', 'super_admin'], true)) {
            return response()->json([
                'success' => false,
                'message' => 'Administrator privileges are required to access this resource.',
                'reason' => 'admin_role_required',
            ], 403);
        }

        if ((string) $actor->id === $id) {
            return response()->json([
                'success' => false,
                'message' => 'Administrators cannot modify their own account status.',
                'reason' => 'self_modification_forbidden',
            ], 403);
        }

        $cleanReason = isset($validated['reason']) ? trim((string) $validated['reason']) : null;
        if ($cleanReason === '') {
            $cleanReason = null;
        }

        $outcome = DB::transaction(function () use ($id, $validated, $actor, $actorRole, $cleanReason, $request): array {
            /** @var User|null $target */
            $target = User::query()->whereKey($id)->lockForUpdate()->first();
            if ($target === null) {
                return ['status' => 404, 'message' => 'Target user account not found.'];
            }

            $targetRole = strtolower(trim((string) $target->role));
            if (in_array($targetRole, ['admin', 'super_admin'], true) && $actorRole !== 'super_admin') {
                return [
                    'status' => 403,
                    'message' => 'Only a Super Admin may modify administrator accounts.',
                    'reason' => 'admin_account_protected',
                ];
            }

            if (! in_array($targetRole, ['customer', 'reseller', 'admin', 'super_admin'], true)) {
                return [
                    'status' => 403,
                    'message' => 'Target account role cannot be modified through this endpoint.',
                    'reason' => 'role_modification_forbidden',
                ];
            }

            $previousStatus = (string) $target->status;
            $newStatus = $validated['status'];
            $changed = $previousStatus !== $newStatus;

            if ($changed) {
                if ($newStatus === 'Suspended') {
                    $target->suspendAndRevokeTokens();
                } else {
                    $target->status = 'Active';
                    $target->save();
                }

                AuditLog::create([
                    'actor_id' => $actor->id,
                    'action' => 'admin.user.status_updated',
                    'entity_type' => 'user',
                    'entity_id' => $target->id,
                    'old_values' => [
                        'status' => $previousStatus,
                        'role' => $target->role,
                    ],
                    'new_values' => array_filter([
                        'status' => $newStatus,
                        'role' => $target->role,
                        'reason' => $cleanReason,
                    ], static fn (mixed $v): bool => $v !== null && $v !== ''),
                    'ip_address' => $request->ip(),
                    'user_agent' => $this->truncateUserAgent($request->userAgent()),
                ]);
            }

            return [
                'status' => 200,
                'user' => $this->serializeAccountById($target),
                'changed' => $changed,
                'new_status' => $newStatus,
            ];
        });

        if ($outcome['status'] !== 200) {
            $body = [
                'success' => false,
                'message' => $outcome['message'],
            ];
            if (isset($outcome['reason'])) {
                $body['reason'] = $outcome['reason'];
            }

            return response()->json($body, $outcome['status']);
        }

        if ($outcome['changed']) {
            $notifiedUser = User::query()->find($id);
            if ($notifiedUser !== null) {
                app(NotificationOutboxService::class)->sendAccountUpdateNotification(
                    user: $notifiedUser,
                    subject: 'Account status updated',
                    summary: "Your account status has been updated to {$outcome['new_status']}.",
                    eventType: 'account_status_updated',
                );
            }
        }

        return response()->json([
            'success' => true,
            'message' => $outcome['changed']
                ? "Account status updated to {$outcome['new_status']}."
                : "Account status is already {$outcome['new_status']}.",
            'data' => [
                'user' => $outcome['user'],
                'changed' => $outcome['changed'],
                'audit_logged' => $outcome['changed'],
            ],
        ]);
    }

    /**
     * PATCH /api/v1/admin/resellers/{id}/tier
     *
     * Update a reseller's pricing tier using canonical supported levels,
     * with admin/self protection and mandatory audit logging.
     */
    public function updateResellerTier(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid reseller identifier format.',
            ], 422);
        }

        if (! $request->has('reseller_level') && $request->has('tier')) {
            $request->merge(['reseller_level' => $request->input('tier')]);
        }

        $validated = $request->validate([
            'reseller_level' => ['required', 'string', Rule::in(ResellerProfile::SUPPORTED_LEVELS)],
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

        if ((string) $actor->id === $id) {
            return response()->json([
                'success' => false,
                'message' => 'Administrators cannot modify their own account.',
                'reason' => 'self_modification_forbidden',
            ], 403);
        }

        $cleanReason = isset($validated['reason']) ? trim((string) $validated['reason']) : null;
        if ($cleanReason === '') {
            $cleanReason = null;
        }

        $outcome = DB::transaction(function () use ($id, $validated, $actor, $cleanReason, $request): array {
            /** @var User|null $target */
            $target = User::query()->whereKey($id)->lockForUpdate()->first();
            if ($target === null) {
                return ['status' => 404, 'message' => 'Target reseller account not found.'];
            }

            $targetRole = strtolower(trim((string) $target->role));
            if (in_array($targetRole, ['admin', 'super_admin'], true)) {
                return [
                    'status' => 403,
                    'message' => 'Administrator accounts cannot be modified through this endpoint.',
                    'reason' => 'admin_account_protected',
                ];
            }

            if ($targetRole !== 'reseller') {
                return [
                    'status' => 422,
                    'message' => 'Reseller tier updates are restricted to reseller accounts.',
                ];
            }

            /** @var ResellerProfile|null $profile */
            $profile = ResellerProfile::query()
                ->where('user_id', $target->id)
                ->lockForUpdate()
                ->first();

            $previousTier = $profile?->reseller_level;
            $newTier = $validated['reseller_level'];
            $changed = $previousTier !== $newTier;

            if ($changed) {
                if ($profile === null) {
                    ResellerProfile::create([
                        'user_id' => $target->id,
                        'reseller_level' => $newTier,
                        'business_name' => null,
                        'api_access_enabled' => false,
                    ]);
                } else {
                    $profile->reseller_level = $newTier;
                    $profile->save();
                }

                AuditLog::create([
                    'actor_id' => $actor->id,
                    'action' => 'admin.reseller.tier_updated',
                    'entity_type' => 'user',
                    'entity_id' => $target->id,
                    'old_values' => [
                        'reseller_level' => $previousTier,
                    ],
                    'new_values' => array_filter([
                        'reseller_level' => $newTier,
                        'reason' => $cleanReason,
                    ], static fn (mixed $v): bool => $v !== null && $v !== ''),
                    'ip_address' => $request->ip(),
                    'user_agent' => $this->truncateUserAgent($request->userAgent()),
                ]);
            }

            return [
                'status' => 200,
                'user' => $this->serializeAccountById($target),
                'changed' => $changed,
                'new_tier' => $newTier,
            ];
        });

        if ($outcome['status'] !== 200) {
            $body = [
                'success' => false,
                'message' => $outcome['message'],
            ];
            if (isset($outcome['reason'])) {
                $body['reason'] = $outcome['reason'];
            }

            return response()->json($body, $outcome['status']);
        }

        if ($outcome['changed']) {
            $notifiedUser = User::query()->find($id);
            if ($notifiedUser !== null) {
                app(NotificationOutboxService::class)->sendAccountUpdateNotification(
                    user: $notifiedUser,
                    subject: 'Reseller tier updated',
                    summary: "Your reseller pricing tier has been updated to {$outcome['new_tier']}.",
                    eventType: 'reseller_tier_updated',
                );
            }
        }

        return response()->json([
            'success' => true,
            'message' => $outcome['changed']
                ? "Reseller tier updated to {$outcome['new_tier']}."
                : "Reseller tier is already {$outcome['new_tier']}.",
            'data' => [
                'user' => $outcome['user'],
                'changed' => $outcome['changed'],
                'audit_logged' => $outcome['changed'],
            ],
        ]);
    }

    private function serializeAccountById(User $user): array
    {
        $wallet = Wallet::query()->where('user_id', $user->id)->first();
        $walletPayload = $wallet !== null
            ? [
                'currency' => (string) $wallet->currency,
                'available_balance_kobo' => (int) $wallet->available_balance_kobo,
                'ledger_balance_kobo' => (int) $wallet->ledger_balance_kobo,
                'locked_balance_kobo' => (int) $wallet->locked_balance_kobo,
                'status' => (string) $wallet->status,
            ]
            : null;

        $payload = [
            'id' => (string) $user->id,
            'full_name' => (string) $user->full_name,
            'email' => (string) $user->email,
            'phone' => $user->phone !== null ? (string) $user->phone : null,
            'role' => (string) $user->role,
            'status' => (string) $user->status,
            'state' => (string) ($user->state ?? ''),
            'referral_code' => $user->referral_code !== null ? (string) $user->referral_code : null,
            'email_verified' => $user->email_verified_at !== null,
            'email_verified_at' => $this->formatIso($user->email_verified_at),
            'kyc_verified' => $user->kyc_verified_at !== null,
            'kyc_verified_at' => $this->formatIso($user->kyc_verified_at),
            'two_factor_enabled' => (bool) $user->two_factor_enabled,
            'last_login_at' => $this->formatIso($user->last_login_at),
            'created_at' => $this->formatIso($user->created_at),
            'wallet' => $walletPayload,
        ];

        if (strtolower(trim((string) $user->role)) === 'reseller') {
            $profile = ResellerProfile::query()->where('user_id', $user->id)->first();
            $payload['reseller_profile'] = $profile !== null
                ? [
                    'reseller_level' => (string) $profile->reseller_level,
                    'business_name' => $profile->business_name !== null ? (string) $profile->business_name : null,
                    'api_access_enabled' => (bool) $profile->api_access_enabled,
                ]
                : null;
        }

        return $payload;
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

    /**
     * Explicit allowlisted serializer for customer directory rows.
     *
     * @return array<string, mixed>
     */
    private function serializeCustomerRow(User $row): array
    {
        return [
            'id' => (string) $row->id,
            'full_name' => (string) $row->full_name,
            'email' => (string) $row->email,
            'phone' => $row->phone !== null ? (string) $row->phone : null,
            'role' => (string) $row->role,
            'status' => (string) $row->status,
            'state' => (string) ($row->state ?? ''),
            'referral_code' => $row->referral_code !== null ? (string) $row->referral_code : null,
            'email_verified' => $row->email_verified_at !== null,
            'email_verified_at' => $this->formatIso($row->email_verified_at),
            'kyc_verified' => $row->kyc_verified_at !== null,
            'kyc_verified_at' => $this->formatIso($row->kyc_verified_at),
            'two_factor_enabled' => (bool) $row->two_factor_enabled,
            'last_login_at' => $this->formatIso($row->last_login_at),
            'created_at' => $this->formatIso($row->created_at),
            'wallet' => $this->serializeWalletProjection($row),
        ];
    }

    /**
     * Explicit allowlisted serializer for reseller directory rows.
     * Does not fabricate reseller_profile fields when no profile row exists.
     *
     * @return array<string, mixed>
     */
    private function serializeResellerRow(User $row): array
    {
        $base = $this->serializeCustomerRow($row);
        $hasProfile = $row->getAttribute('reseller_profile_id') !== null;

        $base['reseller_profile'] = $hasProfile
            ? [
                'reseller_level' => (string) $row->getAttribute('reseller_level'),
                'business_name' => $row->getAttribute('business_name') !== null
                    ? (string) $row->getAttribute('business_name')
                    : null,
                'api_access_enabled' => (bool) $row->getAttribute('api_access_enabled'),
            ]
            : null;

        return $base;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function serializeWalletProjection(User $row): ?array
    {
        if ($row->getAttribute('wallet_id') === null) {
            return null;
        }

        return [
            'currency' => (string) ($row->getAttribute('wallet_currency') ?? 'NGN'),
            'available_balance_kobo' => (int) ($row->getAttribute('wallet_available_balance_kobo') ?? 0),
            'ledger_balance_kobo' => (int) ($row->getAttribute('wallet_ledger_balance_kobo') ?? 0),
            'locked_balance_kobo' => (int) ($row->getAttribute('wallet_locked_balance_kobo') ?? 0),
            'status' => (string) ($row->getAttribute('wallet_status') ?? 'active'),
        ];
    }

    /**
     * @return array{total: int, active: int, pending_verification: int, suspended: int}
     */
    private function computeRoleSummary(Builder $query): array
    {
        $counts = $query
            ->select([
                DB::raw('LOWER(status) as normalized_status'),
                DB::raw('COUNT(*) as aggregate_count'),
            ])
            ->groupBy(DB::raw('LOWER(status)'))
            ->pluck('aggregate_count', 'normalized_status');

        $active = (int) ($counts['active'] ?? 0);
        $pending = (int) ($counts['pending verification'] ?? 0) + (int) ($counts['pending'] ?? 0);
        $suspended = (int) ($counts['suspended'] ?? 0);
        $total = (int) $counts->sum();

        return [
            'total' => $total,
            'active' => $active,
            'pending_verification' => $pending,
            'suspended' => $suspended,
        ];
    }

    /**
     * GET /api/v1/admin/all-users
     *
     * Super Admin directory across all roles (customer, reseller, admin, super_admin).
     */
    public function allUsers(Request $request): JsonResponse
    {
        $perPage = $this->resolvePerPage($request);
        $search = $this->resolveSearch($request);
        $statusFilter = $this->normalizeStatusFilter($request->query('status'));
        $rawRole = $this->resolveStringFilter($request->query('role'));
        $roleFilter = $rawRole !== null ? strtolower($rawRole) : null;

        if ($roleFilter !== null && ! in_array($roleFilter, ['customer', 'reseller', 'admin', 'super_admin'], true)) {
            return response()->json([
                'success' => false,
                'message' => 'Unsupported role filter.',
            ], 422);
        }

        $countsRow = User::query()
            ->select([
                DB::raw('COUNT(*) as total_count'),
                DB::raw("SUM(CASE WHEN LOWER(role) = 'customer' THEN 1 ELSE 0 END) as customer_count"),
                DB::raw("SUM(CASE WHEN LOWER(role) = 'reseller' THEN 1 ELSE 0 END) as reseller_count"),
                DB::raw("SUM(CASE WHEN LOWER(role) = 'admin' THEN 1 ELSE 0 END) as admin_count"),
                DB::raw("SUM(CASE WHEN LOWER(role) = 'super_admin' THEN 1 ELSE 0 END) as super_admin_count"),
            ])
            ->toBase()
            ->first();

        $query = User::query()
            ->leftJoin('wallets', 'wallets.user_id', '=', 'users.id')
            ->select([
                'users.id',
                'users.full_name',
                'users.email',
                'users.phone',
                'users.role',
                'users.status',
                'users.state',
                'users.created_at',
                'wallets.available_balance_kobo as wallet_available_balance_kobo',
            ]);

        if ($roleFilter !== null) {
            $query->whereRaw('LOWER(users.role) = ?', [$roleFilter]);
        }

        if ($statusFilter !== null) {
            $query->whereRaw('LOWER(users.status) = ?', [strtolower($statusFilter)]);
        }

        if ($search !== '') {
            $like = '%' . $this->escapeLike($search) . '%';
            $query->where(function (Builder $q) use ($like): void {
                $q->whereRaw('LOWER(users.full_name) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(users.email) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(users.phone, \'\')) LIKE ?', [$like]);
            });
        }

        $paginator = $query
            ->orderByDesc('users.created_at')
            ->paginate($perPage);

        $items = array_map(fn (User $row): array => [
            'id' => (string) $row->id,
            'full_name' => (string) $row->full_name,
            'email' => (string) $row->email,
            'phone' => $row->phone !== null ? (string) $row->phone : null,
            'role' => strtolower(trim((string) $row->role)),
            'status' => (string) $row->status,
            'state' => $row->state !== null ? (string) $row->state : null,
            'wallet_available_balance_kobo' => $row->wallet_available_balance_kobo !== null
                ? (int) $row->wallet_available_balance_kobo
                : 0,
            'created_at' => $this->formatIso($row->created_at),
        ], $paginator->items());

        return response()->json([
            'success' => true,
            'message' => 'User directory retrieved successfully.',
            'data' => [
                'items' => $items,
                'summary' => [
                    'total' => (int) ($countsRow->total_count ?? 0),
                    'customers' => (int) ($countsRow->customer_count ?? 0),
                    'resellers' => (int) ($countsRow->reseller_count ?? 0),
                    'admins' => (int) ($countsRow->admin_count ?? 0),
                    'super_admins' => (int) ($countsRow->super_admin_count ?? 0),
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
     * PATCH /api/v1/admin/all-users/{id}/role
     *
     * Super Admin role assignment across customer, reseller, admin, and super_admin
     * with mandatory audit reason, AuditLog entry, token revocation, and self-demotion protection.
     */
    public function updateUserRole(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid user identifier format.',
            ], 422);
        }

        $actor = $request->user();
        if ($actor === null || strtolower(trim((string) $actor->role)) !== 'super_admin') {
            return response()->json([
                'success' => false,
                'message' => 'Super Admin privileges are required to update user roles.',
                'reason' => 'super_admin_role_required',
            ], 403);
        }

        if ((string) $actor->id === $id) {
            return response()->json([
                'success' => false,
                'message' => 'Super Admins cannot modify their own role.',
                'reason' => 'self_role_change_forbidden',
            ], 403);
        }

        $validated = $request->validate([
            'role' => ['required', 'string', Rule::in(['customer', 'reseller', 'admin', 'super_admin'])],
            'reason' => ['required', 'string', 'min:8', 'max:500'],
        ]);

        $cleanReason = trim((string) $validated['reason']);
        if (Str::length($cleanReason) < 8) {
            return response()->json([
                'success' => false,
                'message' => 'The audit reason must contain at least 8 non-whitespace characters.',
                'errors' => [
                    'reason' => ['The audit reason must contain at least 8 non-whitespace characters.'],
                ],
            ], 422);
        }

        $newRole = strtolower(trim((string) $validated['role']));

        $outcome = DB::transaction(function () use ($id, $newRole, $cleanReason, $actor, $request): array {
            /** @var User|null $target */
            $target = User::query()->whereKey($id)->lockForUpdate()->first();
            if ($target === null) {
                return ['status' => 404, 'message' => 'Target user account not found.'];
            }

            $oldRole = strtolower(trim((string) $target->role));
            $changed = $oldRole !== $newRole;

            if ($changed) {
                $target->role = $newRole;
                $target->save();
                $target->tokens()->delete();

                if ($newRole === 'reseller') {
                    ResellerProfile::query()->firstOrCreate(
                        ['user_id' => $target->id],
                        [
                            'reseller_level' => ResellerProfile::LEVEL_STANDARD,
                            'api_access_enabled' => false,
                        ]
                    );
                }

                AuditLog::create([
                    'actor_id' => $actor->id,
                    'action' => 'admin.user.role_updated',
                    'entity_type' => 'user',
                    'entity_id' => $target->id,
                    'old_values' => ['role' => $oldRole],
                    'new_values' => [
                        'role' => $newRole,
                        'reason' => $cleanReason,
                    ],
                    'ip_address' => $request->ip(),
                    'user_agent' => $this->truncateUserAgent($request->userAgent()),
                ]);
            }

            return [
                'status' => 200,
                'user' => [
                    'id' => (string) $target->id,
                    'full_name' => (string) $target->full_name,
                    'email' => (string) $target->email,
                    'role' => strtolower(trim((string) $target->role)),
                    'status' => (string) $target->status,
                ],
                'changed' => $changed,
            ];
        });

        if ($outcome['status'] !== 200) {
            return response()->json([
                'success' => false,
                'message' => $outcome['message'],
            ], $outcome['status']);
        }

        if ($outcome['changed']) {
            $notifiedUser = User::query()->find($id);
            if ($notifiedUser !== null) {
                $roleLabel = ucfirst(str_replace('_', ' ', (string) $outcome['user']['role']));
                app(NotificationOutboxService::class)->sendAccountUpdateNotification(
                    user: $notifiedUser,
                    subject: 'Account role updated',
                    summary: "Your account role on SWIFTPAY DATA SUB has been updated to {$roleLabel}. Please sign in again to access your updated portal.",
                    eventType: 'account_role_updated',
                );
            }
        }

        return response()->json([
            'success' => true,
            'message' => $outcome['changed'] ? 'User role updated successfully.' : 'User role is unchanged.',
            'data' => [
                'user' => $outcome['user'],
                'changed' => $outcome['changed'],
                'audit_logged' => $outcome['changed'],
            ],
        ]);
    }

    /**
     * PATCH /api/v1/admin/all-users/{id}
     *
     * Super Admin only: correct a user's registration details (name, email, phone, state, business name)
     * with uniqueness checks and immutable audit logging.
     */
    public function updateUserDetails(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid user identifier format.',
            ], 422);
        }

        /** @var User $actor */
        $actor = $request->user();
        if (strtolower(trim((string) $actor->role)) !== 'super_admin') {
            return response()->json([
                'success' => false,
                'message' => 'Super Admin access required.',
            ], 403);
        }

        $validated = $request->validate([
            'full_name' => ['sometimes', 'required', 'string', 'min:2', 'max:120'],
            'email' => ['sometimes', 'required', 'string', 'email', 'max:255', Rule::unique('users', 'email')->ignore($id)],
            'phone' => ['sometimes', 'nullable', 'string', 'max:20', Rule::unique('users', 'phone')->ignore($id)],
            'state' => ['sometimes', 'nullable', 'string', 'max:80'],
            'business_name' => ['sometimes', 'nullable', 'string', 'max:150'],
            'reason' => ['required', 'string', 'min:8', 'max:500'],
        ]);

        $cleanReason = trim((string) $validated['reason']);
        if (Str::length($cleanReason) < 8) {
            return response()->json([
                'success' => false,
                'message' => 'The audit reason must contain at least 8 non-whitespace characters.',
            ], 422);
        }

        $outcome = DB::transaction(function () use ($id, $validated, $cleanReason, $actor, $request): array {
            /** @var User|null $target */
            $target = User::query()->whereKey($id)->lockForUpdate()->first();
            if ($target === null) {
                return ['status' => 404, 'message' => 'Target user account not found.'];
            }

            $oldValues = [];
            $newValues = [];

            if (array_key_exists('full_name', $validated)) {
                $nextName = trim((string) $validated['full_name']);
                if ($nextName !== '' && $nextName !== $target->full_name) {
                    $oldValues['full_name'] = $target->full_name;
                    $newValues['full_name'] = $nextName;
                    $target->full_name = $nextName;
                }
            }

            if (array_key_exists('email', $validated)) {
                $nextEmail = strtolower(trim((string) $validated['email']));
                if ($nextEmail !== '' && $nextEmail !== strtolower((string) $target->email)) {
                    $oldValues['email'] = $target->email;
                    $newValues['email'] = $nextEmail;
                    $target->email = $nextEmail;
                    $target->email_verified_at = null;
                }
            }

            if (array_key_exists('phone', $validated)) {
                $rawPhone = $validated['phone'];
                $nextPhone = is_string($rawPhone) && trim($rawPhone) !== '' ? trim($rawPhone) : null;
                if ($nextPhone !== $target->phone) {
                    $oldValues['phone'] = $target->phone;
                    $newValues['phone'] = $nextPhone;
                    $target->phone = $nextPhone;
                }
            }

            if (array_key_exists('state', $validated)) {
                $rawState = $validated['state'];
                $nextState = is_string($rawState) && trim($rawState) !== '' ? trim($rawState) : null;
                if ($nextState !== $target->state) {
                    $oldValues['state'] = $target->state;
                    $newValues['state'] = $nextState;
                    $target->state = $nextState;
                }
            }

            if (array_key_exists('business_name', $validated)) {
                $rawBiz = $validated['business_name'];
                $nextBiz = is_string($rawBiz) && trim($rawBiz) !== '' ? trim($rawBiz) : null;
                $resellerProfile = ResellerProfile::query()->where('user_id', $target->id)->first();
                if ($resellerProfile !== null && $nextBiz !== $resellerProfile->business_name) {
                    $oldValues['business_name'] = $resellerProfile->business_name;
                    $newValues['business_name'] = $nextBiz;
                    $resellerProfile->business_name = $nextBiz;
                    $resellerProfile->save();
                }
            }

            $changed = $newValues !== [];
            if ($changed) {
                $target->save();

                AuditLog::create([
                    'actor_id' => $actor->id,
                    'action' => 'admin.user.details_updated',
                    'entity_type' => 'user',
                    'entity_id' => $target->id,
                    'old_values' => $oldValues,
                    'new_values' => array_merge($newValues, ['reason' => $cleanReason]),
                    'ip_address' => $request->ip(),
                    'user_agent' => $this->truncateUserAgent($request->userAgent()),
                ]);
            }

            return [
                'status' => 200,
                'user' => [
                    'id' => (string) $target->id,
                    'full_name' => (string) $target->full_name,
                    'email' => (string) $target->email,
                    'phone' => $target->phone !== null ? (string) $target->phone : null,
                    'role' => strtolower(trim((string) $target->role)),
                    'status' => (string) $target->status,
                    'state' => $target->state !== null ? (string) $target->state : null,
                ],
                'changed' => $changed,
            ];
        });

        if ($outcome['status'] !== 200) {
            return response()->json([
                'success' => false,
                'message' => $outcome['message'],
            ], $outcome['status']);
        }

        if ($outcome['changed']) {
            $notifiedUser = User::query()->find($id);
            if ($notifiedUser !== null) {
                app(NotificationOutboxService::class)->sendAccountUpdateNotification(
                    user: $notifiedUser,
                    subject: 'Account details updated',
                    summary: 'Your account registration details have been updated by an administrator.',
                    eventType: 'account_details_updated',
                );
            }
        }

        return response()->json([
            'success' => true,
            'message' => $outcome['changed']
                ? 'User details updated successfully.'
                : 'No user details were changed.',
            'data' => [
                'user' => $outcome['user'],
                'changed' => $outcome['changed'],
                'audit_logged' => $outcome['changed'],
            ],
        ]);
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
        $clean = $this->resolveStringFilter($raw);
        if ($clean === null) {
            return null;
        }

        return match (strtolower($clean)) {
            'active' => 'Active',
            'suspended' => 'Suspended',
            'pending', 'pending verification' => 'Pending Verification',
            default => $clean,
        };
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
        return str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $value);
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
