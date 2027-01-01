<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\SecurityEvent;
use App\Services\Security\SecurityEventService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class SuperAdminSecurityMonitoringController extends Controller
{
    private const DEFAULT_PER_PAGE = 25;
    private const MAX_PER_PAGE = 100;
    private const WINDOW_HOURS = 24;

    public function __construct(
        private readonly SecurityEventService $securityEventService,
    ) {}

    /**
     * GET /api/v1/admin/monitoring/security
     *
     * Read-only security monitoring overview and paginated recent events for Super Admins.
     */
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'severity' => ['nullable', 'string', Rule::in(SecurityEvent::SEVERITIES)],
            'event_type' => ['nullable', 'string', 'max:100'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:' . self::MAX_PER_PAGE],
            'page' => ['nullable', 'integer', 'min:1'],
        ]);

        $perPage = (int) ($validated['per_page'] ?? self::DEFAULT_PER_PAGE);
        $severityFilter = isset($validated['severity']) ? trim((string) $validated['severity']) : null;
        $eventTypeFilter = isset($validated['event_type']) ? trim((string) $validated['event_type']) : null;

        $since = now()->subHours(self::WINDOW_HOURS);

        $totalLast24h = SecurityEvent::query()
            ->where('created_at', '>=', $since)
            ->count();

        $rawSeverityCounts = SecurityEvent::query()
            ->where('created_at', '>=', $since)
            ->select('severity', DB::raw('COUNT(*) as aggregate_count'))
            ->groupBy('severity')
            ->pluck('aggregate_count', 'severity');

        $bySeverity = [];
        foreach (SecurityEvent::SEVERITIES as $severity) {
            $bySeverity[$severity] = (int) ($rawSeverityCounts[$severity] ?? 0);
        }

        $byEventType = SecurityEvent::query()
            ->where('created_at', '>=', $since)
            ->select('event_type', DB::raw('COUNT(*) as aggregate_count'))
            ->groupBy('event_type')
            ->orderByDesc('aggregate_count')
            ->orderBy('event_type')
            ->get()
            ->map(static fn (SecurityEvent $row): array => [
                'event_type' => (string) $row->event_type,
                'count' => (int) $row->getAttribute('aggregate_count'),
            ])
            ->values()
            ->all();

        $existingEventTypes = SecurityEvent::query()
            ->select('event_type')
            ->distinct()
            ->orderBy('event_type')
            ->pluck('event_type')
            ->map(static fn (mixed $type): string => (string) $type)
            ->all();

        $availableEventTypes = array_values(array_unique(array_merge([
            SecurityEvent::EVENT_PIN_LOCKOUT,
            SecurityEvent::EVENT_PAYSTACK_INVALID_SIGNATURE,
        ], $existingEventTypes)));
        sort($availableEventTypes);

        $eventsQuery = SecurityEvent::query()
            ->select([
                'id',
                'event_type',
                'severity',
                'actor_user_id',
                'target_user_id',
                'source_ip',
                'metadata',
                'created_at',
            ]);

        if ($severityFilter !== null && $severityFilter !== '') {
            $eventsQuery->where('severity', $severityFilter);
        }

        if ($eventTypeFilter !== null && $eventTypeFilter !== '') {
            $eventsQuery->where('event_type', $eventTypeFilter);
        }

        $paginator = $eventsQuery
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->paginate($perPage);

        $items = array_map(function (SecurityEvent $event): array {
            $rawMetadata = is_array($event->metadata) ? $event->metadata : [];
            $safeMetadata = $this->securityEventService->sanitizeMetadata($rawMetadata);

            return [
                'id' => (string) $event->id,
                'event_type' => (string) $event->event_type,
                'severity' => (string) $event->severity,
                'actor_user_id' => $event->actor_user_id !== null ? (string) $event->actor_user_id : null,
                'target_user_id' => $event->target_user_id !== null ? (string) $event->target_user_id : null,
                'source_ip' => $event->source_ip !== null ? (string) $event->source_ip : null,
                'metadata' => $safeMetadata === [] ? null : $safeMetadata,
                'created_at' => $event->created_at?->toIso8601String(),
            ];
        }, $paginator->items());

        return response()->json([
            'success' => true,
            'message' => 'Security monitoring overview retrieved successfully.',
            'data' => [
                'summary' => [
                    'window_hours' => self::WINDOW_HOURS,
                    'total_last_24h' => $totalLast24h,
                    'by_severity' => $bySeverity,
                    'by_event_type' => $byEventType,
                ],
                'filters' => [
                    'severities' => SecurityEvent::SEVERITIES,
                    'event_types' => $availableEventTypes,
                ],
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
}
