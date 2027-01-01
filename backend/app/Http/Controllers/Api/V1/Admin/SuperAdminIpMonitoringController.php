<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\IpBlock;
use App\Models\SecurityEvent;
use App\Services\Security\IpBlockService;
use App\Services\Security\SecurityEventService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use InvalidArgumentException;

class SuperAdminIpMonitoringController extends Controller
{
    private const DEFAULT_PER_PAGE = 25;
    private const MAX_PER_PAGE = 100;
    private const ALLOWED_STATUS_FILTERS = ['all', 'active', 'expired', 'unblocked'];

    public function __construct(
        private readonly IpBlockService $ipBlockService,
        private readonly SecurityEventService $securityEventService,
    ) {}

    /**
     * GET /api/v1/admin/monitoring/ips
     *
     * Paginated IP block history (masked IPs only) + 24h suspicious security-event summary by masked IP.
     */
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'status' => ['nullable', 'string', Rule::in(self::ALLOWED_STATUS_FILTERS)],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:' . self::MAX_PER_PAGE],
            'page' => ['nullable', 'integer', 'min:1'],
        ]);

        $statusFilter = (string) ($validated['status'] ?? 'all');
        $perPage = (int) ($validated['per_page'] ?? self::DEFAULT_PER_PAGE);
        $now = now();

        $query = IpBlock::query()
            ->leftJoin('users as blocker', 'blocker.id', '=', 'ip_blocks.blocked_by_user_id')
            ->leftJoin('users as unblocker', 'unblocker.id', '=', 'ip_blocks.unblocked_by_user_id')
            ->select([
                'ip_blocks.id',
                'ip_blocks.ip_masked',
                'ip_blocks.block_type',
                'ip_blocks.reason',
                'ip_blocks.blocked_by_user_id',
                'ip_blocks.expires_at',
                'ip_blocks.unblocked_at',
                'ip_blocks.unblocked_by_user_id',
                'ip_blocks.created_at',
                'blocker.full_name as blocked_by_name',
                'blocker.role as blocked_by_role',
                'unblocker.full_name as unblocked_by_name',
                'unblocker.role as unblocked_by_role',
            ]);

        if ($statusFilter === 'active') {
            $query->whereNull('ip_blocks.unblocked_at')
                ->where(function (Builder $q) use ($now): void {
                    $q->whereNull('ip_blocks.expires_at')
                        ->orWhere('ip_blocks.expires_at', '>', $now);
                });
        } elseif ($statusFilter === 'expired') {
            $query->whereNull('ip_blocks.unblocked_at')
                ->whereNotNull('ip_blocks.expires_at')
                ->where('ip_blocks.expires_at', '<=', $now);
        } elseif ($statusFilter === 'unblocked') {
            $query->whereNotNull('ip_blocks.unblocked_at');
        }

        $paginator = $query
            ->orderByDesc('ip_blocks.created_at')
            ->orderByDesc('ip_blocks.id')
            ->paginate($perPage);

        $items = array_map(static function (IpBlock $block) use ($now): array {
            if ($block->unblocked_at !== null) {
                $status = 'unblocked';
            } elseif ($block->expires_at !== null && $block->expires_at->lessThanOrEqualTo($now)) {
                $status = 'expired';
            } else {
                $status = 'active';
            }

            return [
                'id' => (string) $block->id,
                'ip_masked' => (string) $block->ip_masked,
                'block_type' => (string) $block->block_type,
                'reason' => (string) $block->reason,
                'status' => $status,
                'blocked_by' => $block->blocked_by_user_id !== null
                    ? [
                        'id' => (string) $block->blocked_by_user_id,
                        'full_name' => (string) ($block->getAttribute('blocked_by_name') ?? ''),
                        'role' => (string) ($block->getAttribute('blocked_by_role') ?? ''),
                    ]
                    : null,
                'unblocked_by' => $block->unblocked_by_user_id !== null
                    ? [
                        'id' => (string) $block->unblocked_by_user_id,
                        'full_name' => (string) ($block->getAttribute('unblocked_by_name') ?? ''),
                        'role' => (string) ($block->getAttribute('unblocked_by_role') ?? ''),
                    ]
                    : null,
                'created_at' => $block->created_at?->toIso8601String(),
                'expires_at' => $block->expires_at?->toIso8601String(),
                'unblocked_at' => $block->unblocked_at?->toIso8601String(),
            ];
        }, $paginator->items());

        $suspiciousIpActivity = SecurityEvent::query()
            ->where('created_at', '>=', $now->copy()->subHours(24))
            ->whereNotNull('source_ip')
            ->selectRaw("
                source_ip,
                COUNT(*) as event_count,
                SUM(CASE WHEN severity = 'critical' THEN 1 ELSE 0 END) as critical_count,
                SUM(CASE WHEN severity = 'warning' THEN 1 ELSE 0 END) as warning_count,
                MAX(created_at) as latest_at
            ")
            ->groupBy('source_ip')
            ->orderByDesc('event_count')
            ->limit(20)
            ->get()
            ->map(static fn (SecurityEvent $row): array => [
                'ip_masked' => (string) $row->source_ip,
                'event_count' => (int) $row->getAttribute('event_count'),
                'critical_count' => (int) $row->getAttribute('critical_count'),
                'warning_count' => (int) $row->getAttribute('warning_count'),
                'latest_at' => $row->getAttribute('latest_at') !== null
                    ? (string) $row->getAttribute('latest_at')
                    : null,
            ])
            ->values()
            ->all();

        return response()->json([
            'success' => true,
            'message' => 'IP monitoring overview retrieved successfully.',
            'data' => [
                'items' => $items,
                'suspicious_activity_24h' => $suspiciousIpActivity,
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
     * POST /api/v1/admin/monitoring/ips/block
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'ip_address' => ['required', 'string', 'max:45'],
            'block_type' => ['required', 'string', Rule::in(IpBlock::TYPES)],
            'reason' => ['required', 'string', 'min:5', 'max:255'],
            'duration_minutes' => ['required_if:block_type,temporary', 'nullable', 'integer', 'min:15', 'max:1440'],
            'confirm_permanent' => ['nullable', 'boolean'],
        ]);

        try {
            $normalizedIp = $this->ipBlockService->normalizeIp((string) $validated['ip_address']);
        } catch (InvalidArgumentException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 422);
        }

        $clientIp = $request->ip();
        if (is_string($clientIp) && $clientIp !== '') {
            try {
                if ($this->ipBlockService->normalizeIp($clientIp) === $normalizedIp) {
                    return response()->json([
                        'success' => false,
                        'message' => 'Cannot block your currently active Super Admin IP address.',
                    ], 422);
                }
            } catch (InvalidArgumentException) {
                // Ignore invalid client IP edge case.
            }
        }

        $blockType = (string) $validated['block_type'];
        if ($blockType === IpBlock::TYPE_PERMANENT && ($validated['confirm_permanent'] ?? false) !== true) {
            return response()->json([
                'success' => false,
                'message' => 'Explicit confirmation (confirm_permanent = true) is required for permanent IP blocks.',
            ], 422);
        }

        $actor = $request->user();
        $actorId = $actor !== null ? (string) $actor->id : null;
        $reason = trim((string) $validated['reason']);

        try {
            $block = DB::transaction(function () use ($blockType, $normalizedIp, $validated, $reason, $actorId): IpBlock {
                $created = $blockType === IpBlock::TYPE_TEMPORARY
                    ? $this->ipBlockService->blockTemporary(
                        ip: $normalizedIp,
                        durationMinutes: (int) $validated['duration_minutes'],
                        reason: $reason,
                        actorUserId: $actorId,
                    )
                    : $this->ipBlockService->blockPermanent(
                        ip: $normalizedIp,
                        reason: $reason,
                        actorUserId: $actorId,
                    );

                AuditLog::create([
                    'actor_id' => $actorId,
                    'action' => SecurityEvent::EVENT_IP_BLOCKED,
                    'entity_type' => 'ip_block',
                    'entity_id' => (string) $created->id,
                    'old_values' => null,
                    'new_values' => [
                        'ip_masked' => $created->ip_masked,
                        'block_type' => $created->block_type,
                        'reason' => $created->reason,
                        'expires_at' => $created->expires_at?->toIso8601String(),
                    ],
                ]);

                return $created;
            });
        } catch (InvalidArgumentException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 422);
        }

        $this->securityEventService->record(
            eventType: SecurityEvent::EVENT_IP_BLOCKED,
            severity: SecurityEvent::SEVERITY_WARNING,
            actorUserId: $actorId,
            sourceIp: $request->ip(),
            metadata: [
                'block_id' => (string) $block->id,
                'ip_masked' => (string) $block->ip_masked,
                'block_type' => (string) $block->block_type,
                'reason' => (string) $block->reason,
                'actor_user_id' => $actorId,
            ],
        );

        return response()->json([
            'success' => true,
            'message' => 'IP address blocked successfully.',
            'data' => [
                'id' => (string) $block->id,
                'ip_masked' => (string) $block->ip_masked,
                'block_type' => (string) $block->block_type,
                'reason' => (string) $block->reason,
                'status' => 'active',
                'blocked_by_user_id' => $actorId,
                'created_at' => $block->created_at?->toIso8601String(),
                'expires_at' => $block->expires_at?->toIso8601String(),
            ],
        ], 201);
    }

    /**
     * POST /api/v1/admin/monitoring/ips/{id}/unblock
     */
    public function unblock(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid IP block identifier.',
            ], 422);
        }

        $block = IpBlock::query()->where('id', $id)->first();
        if ($block === null) {
            return response()->json([
                'success' => false,
                'message' => 'IP block record not found.',
            ], 404);
        }

        if ($block->unblocked_at !== null) {
            return response()->json([
                'success' => false,
                'message' => 'This IP block has already been manually unblocked.',
            ], 422);
        }

        if ($block->expires_at !== null && $block->expires_at->lessThanOrEqualTo(now())) {
            return response()->json([
                'success' => false,
                'message' => 'This temporary IP block has already expired.',
            ], 422);
        }

        $actor = $request->user();
        $actorId = $actor !== null ? (string) $actor->id : null;

        DB::transaction(function () use ($block, $actorId): void {
            $unblocked = $this->ipBlockService->unblockById((string) $block->id, $actorId);
            if (! $unblocked) {
                throw new InvalidArgumentException('Unable to unblock IP record.');
            }

            AuditLog::create([
                'actor_id' => $actorId,
                'action' => SecurityEvent::EVENT_IP_UNBLOCKED,
                'entity_type' => 'ip_block',
                'entity_id' => (string) $block->id,
                'old_values' => [
                    'status' => 'active',
                    'ip_masked' => $block->ip_masked,
                ],
                'new_values' => [
                    'status' => 'unblocked',
                    'ip_masked' => $block->ip_masked,
                ],
            ]);
        });

        $block->refresh();

        $this->securityEventService->record(
            eventType: SecurityEvent::EVENT_IP_UNBLOCKED,
            severity: SecurityEvent::SEVERITY_INFO,
            actorUserId: $actorId,
            sourceIp: $request->ip(),
            metadata: [
                'block_id' => (string) $block->id,
                'ip_masked' => (string) $block->ip_masked,
                'block_type' => (string) $block->block_type,
                'reason' => (string) $block->reason,
                'actor_user_id' => $actorId,
            ],
        );

        return response()->json([
            'success' => true,
            'message' => 'IP address unblocked successfully.',
            'data' => [
                'id' => (string) $block->id,
                'ip_masked' => (string) $block->ip_masked,
                'block_type' => (string) $block->block_type,
                'status' => 'unblocked',
                'unblocked_by_user_id' => $actorId,
                'unblocked_at' => $block->unblocked_at?->toIso8601String(),
            ],
        ]);
    }
}
