<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\SecurityEvent;
use App\Models\User;
use App\Services\Security\SecurityEventService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Laravel\Sanctum\PersonalAccessToken;

class SuperAdminSessionMonitoringController extends Controller
{
    private const DEFAULT_PER_PAGE = 25;
    private const MAX_PER_PAGE = 100;
    private const ALLOWED_ROLES = ['customer', 'reseller', 'admin', 'super_admin'];

    public function __construct(
        private readonly SecurityEventService $securityEventService,
    ) {}

    /**
     * GET /api/v1/admin/monitoring/sessions
     *
     * List active Sanctum sessions belonging to users, ordered by last activity.
     * Applies Sanctum's expiration rules (explicit expires_at and global config('sanctum.expiration')).
     */
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'role' => ['nullable', 'string', Rule::in(self::ALLOWED_ROLES)],
            'search' => ['nullable', 'string', 'max:100'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:' . self::MAX_PER_PAGE],
            'page' => ['nullable', 'integer', 'min:1'],
        ]);

        $perPage = (int) ($validated['per_page'] ?? self::DEFAULT_PER_PAGE);
        $roleFilter = isset($validated['role']) ? trim((string) $validated['role']) : null;
        $search = isset($validated['search']) ? strtolower(trim((string) $validated['search'])) : '';

        $now = now();
        $globalExpiration = config('sanctum.expiration');
        $expirationMinutes = is_numeric($globalExpiration) && (int) $globalExpiration > 0
            ? (int) $globalExpiration
            : null;

        $userMorphClass = (new User())->getMorphClass();
        $currentTokenId = $request->user()?->currentAccessToken()?->id;

        $query = PersonalAccessToken::query()
            ->join('users', function ($join) use ($userMorphClass): void {
                $join->on('users.id', '=', 'personal_access_tokens.tokenable_id')
                    ->where('personal_access_tokens.tokenable_type', '=', $userMorphClass);
            })
            ->select([
                'personal_access_tokens.id',
                'personal_access_tokens.name',
                'personal_access_tokens.last_used_at',
                'personal_access_tokens.expires_at',
                'personal_access_tokens.created_at',
                'users.id as user_id',
                'users.full_name as user_full_name',
                'users.role as user_role',
                'users.status as user_status',
            ])
            ->where(function (Builder $q) use ($now): void {
                $q->whereNull('personal_access_tokens.expires_at')
                    ->orWhere('personal_access_tokens.expires_at', '>', $now);
            });

        if ($expirationMinutes !== null) {
            $query->where(
                'personal_access_tokens.created_at',
                '>',
                $now->copy()->subMinutes($expirationMinutes)
            );
        }

        if ($roleFilter !== null && $roleFilter !== '') {
            $query->where('users.role', $roleFilter);
        }

        if ($search !== '') {
            $like = '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $search) . '%';
            $query->where(function (Builder $q) use ($like): void {
                $q->whereRaw("LOWER(users.full_name) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(users.email) LIKE ? ESCAPE '!'", [$like]);
            });
        }

        $paginator = $query
            ->orderByDesc(DB::raw('COALESCE(personal_access_tokens.last_used_at, personal_access_tokens.created_at)'))
            ->orderByDesc('personal_access_tokens.id')
            ->paginate($perPage);

        $items = array_map(static function (PersonalAccessToken $token) use ($currentTokenId): array {
            $tokenId = (int) $token->id;

            return [
                'id' => $tokenId,
                'name' => (string) $token->name,
                'created_at' => $token->created_at?->toIso8601String(),
                'last_used_at' => $token->last_used_at?->toIso8601String(),
                'expires_at' => $token->expires_at?->toIso8601String(),
                'is_current' => $currentTokenId !== null && $tokenId === (int) $currentTokenId,
                'user' => [
                    'id' => (string) $token->getAttribute('user_id'),
                    'full_name' => (string) $token->getAttribute('user_full_name'),
                    'role' => (string) $token->getAttribute('user_role'),
                    'status' => (string) $token->getAttribute('user_status'),
                ],
            ];
        }, $paginator->items());

        return response()->json([
            'success' => true,
            'message' => 'Active sessions retrieved successfully.',
            'data' => [
                'items' => $items,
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
     * DELETE /api/v1/admin/monitoring/sessions/{tokenId}
     *
     * Revoke an individual active Sanctum session by database ID.
     */
    public function destroy(Request $request, string $tokenId): JsonResponse
    {
        if (! ctype_digit($tokenId) || (int) $tokenId <= 0) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid session identifier.',
            ], 422);
        }

        $numericId = (int) $tokenId;
        $userMorphClass = (new User())->getMorphClass();

        $token = PersonalAccessToken::query()
            ->select(['id', 'tokenable_type', 'tokenable_id', 'name'])
            ->where('id', $numericId)
            ->where('tokenable_type', $userMorphClass)
            ->first();

        if ($token === null) {
            return response()->json([
                'success' => false,
                'message' => 'Active session not found.',
            ], 404);
        }

        $currentTokenId = $request->user()?->currentAccessToken()?->id;
        if ($currentTokenId !== null && (int) $token->id === (int) $currentTokenId) {
            return response()->json([
                'success' => false,
                'message' => 'Cannot revoke your currently authenticated Super Admin session.',
            ], 422);
        }

        $actor = $request->user();
        $targetUserId = (string) $token->tokenable_id;
        $tokenName = (string) $token->name;
        $revokedTokenId = (int) $token->id;

        $token->delete();

        AuditLog::create([
            'actor_id' => $actor?->id,
            'action' => SecurityEvent::EVENT_SESSION_REVOKED,
            'entity_type' => 'personal_access_token',
            'entity_id' => (string) $revokedTokenId,
            'old_values' => null,
            'new_values' => [
                'target_user_id' => $targetUserId,
                'token_name' => $tokenName,
            ],
        ]);

        $this->securityEventService->record(
            eventType: SecurityEvent::EVENT_SESSION_REVOKED,
            severity: SecurityEvent::SEVERITY_INFO,
            actorUserId: $actor !== null ? (string) $actor->id : null,
            targetUserId: $targetUserId,
            sourceIp: $request->ip(),
            metadata: [
                'session_id' => $revokedTokenId,
                'session_name' => $tokenName,
            ],
        );

        return response()->json([
            'success' => true,
            'message' => 'Session revoked successfully.',
            'data' => [
                'revoked_token_id' => $revokedTokenId,
                'target_user_id' => $targetUserId,
            ],
        ]);
    }
}
