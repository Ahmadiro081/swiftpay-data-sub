<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

class AdminAuditLogController extends Controller
{
    private const DEFAULT_PER_PAGE = 25;
    private const MAX_PER_PAGE = 100;

    /**
     * GET /api/v1/admin/audit-logs
     *
     * Read-only paginated audit trail for authenticated administrators.
     * Omits raw IP address and user-agent headers by default; exposes actor identity,
     * action, entity reference, previous/new values, and timestamp.
     */
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'from_date' => ['nullable', 'date_format:Y-m-d'],
            'to_date' => ['nullable', 'date_format:Y-m-d'],
        ]);

        $perPage = $this->resolvePerPage($request);
        $search = $this->resolveSearch($request);
        $actionFilter = $this->resolveStringFilter($request->query('action'));

        $fromDateRaw = $validated['from_date'] ?? null;
        $toDateRaw = $validated['to_date'] ?? null;

        if ($fromDateRaw !== null && $toDateRaw !== null && $fromDateRaw > $toDateRaw) {
            return response()->json([
                'success' => false,
                'message' => 'The start date cannot be later than the end date.',
            ], 422);
        }

        $query = AuditLog::query()
            ->leftJoin('users', 'users.id', '=', 'audit_logs.actor_id')
            ->select([
                'audit_logs.id',
                'audit_logs.actor_id',
                'audit_logs.action',
                'audit_logs.entity_type',
                'audit_logs.entity_id',
                'audit_logs.old_values',
                'audit_logs.new_values',
                'audit_logs.created_at',
                'users.full_name as actor_full_name',
                'users.email as actor_email',
                'users.role as actor_role',
            ]);

        if ($actionFilter !== null) {
            $query->whereRaw('LOWER(audit_logs.action) = ?', [strtolower($actionFilter)]);
        }

        if ($fromDateRaw !== null) {
            $query->where(
                'audit_logs.created_at',
                '>=',
                Carbon::createFromFormat('Y-m-d', $fromDateRaw)->startOfDay()
            );
        }

        if ($toDateRaw !== null) {
            $query->where(
                'audit_logs.created_at',
                '<=',
                Carbon::createFromFormat('Y-m-d', $toDateRaw)->endOfDay()
            );
        }

        if ($search !== '') {
            $like = '%' . $this->escapeLike($search) . '%';
            $query->where(function (Builder $q) use ($like): void {
                $q->whereRaw("LOWER(audit_logs.action) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(audit_logs.entity_type, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(audit_logs.entity_id, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(users.full_name, '')) LIKE ? ESCAPE '!'", [$like])
                    ->orWhereRaw("LOWER(COALESCE(users.email, '')) LIKE ? ESCAPE '!'", [$like]);
            });
        }

        $paginator = $query
            ->orderByDesc('audit_logs.created_at')
            ->paginate($perPage);

        $items = array_map(function (AuditLog $log): array {
            return [
                'id' => (string) $log->id,
                'action' => (string) $log->action,
                'entity_type' => $log->entity_type !== null ? (string) $log->entity_type : null,
                'entity_id' => $log->entity_id !== null ? (string) $log->entity_id : null,
                'old_values' => $log->old_values,
                'new_values' => $log->new_values,
                'actor' => $log->actor_id !== null
                    ? [
                        'id' => (string) $log->actor_id,
                        'full_name' => (string) ($log->getAttribute('actor_full_name') ?? ''),
                        'email' => (string) ($log->getAttribute('actor_email') ?? ''),
                        'role' => (string) ($log->getAttribute('actor_role') ?? ''),
                    ]
                    : null,
                'created_at' => $log->created_at?->toIso8601String(),
            ];
        }, $paginator->items());

        return response()->json([
            'success' => true,
            'message' => 'Audit logs retrieved successfully.',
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
}
