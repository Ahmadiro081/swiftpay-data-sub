<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\NotificationOutbox;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;

class NotificationController extends Controller
{
    private function pushTokenCacheKey(string $userId): string
    {
        return "swiftpay_push_tokens:{$userId}";
    }

    /**
     * @return array<string, mixed>
     */
    private function serializeNotification(NotificationOutbox $row): array
    {
        $meta = is_array($row->metadata) ? $row->metadata : [];
        $readAt = isset($meta['read_at']) && is_string($meta['read_at']) ? $meta['read_at'] : null;

        return [
            'id' => (string) $row->id,
            'audience' => (string) ($meta['audience'] ?? 'user'),
            'template_key' => isset($meta['template_key']) ? (string) $meta['template_key'] : null,
            'title' => (string) ($row->subject ?: 'Notification'),
            'message' => (string) ($row->payload ?: ''),
            'action_url' => isset($meta['action_url']) && is_string($meta['action_url']) ? $meta['action_url'] : null,
            'channels' => is_array($meta['channels'] ?? null) ? array_values($meta['channels']) : ['in_app'],
            'read' => $readAt !== null,
            'read_at' => $readAt,
            'created_at' => $row->created_at?->toIso8601String(),
        ];
    }

    private function countUnread(string $userId): int
    {
        return NotificationOutbox::query()
            ->where('user_id', $userId)
            ->where('channel', 'in_app')
            ->get()
            ->filter(static function (NotificationOutbox $row): bool {
                $meta = is_array($row->metadata) ? $row->metadata : [];
                return empty($meta['read_at']);
            })
            ->count();
    }

    /**
     * GET /api/v1/notifications
     */
    public function index(Request $request): JsonResponse
    {
        $user = $request->user();
        $perPage = max(1, min(100, (int) $request->query('per_page', 30)));

        $paginator = NotificationOutbox::query()
            ->where('user_id', $user->id)
            ->where('channel', 'in_app')
            ->orderByDesc('created_at')
            ->paginate($perPage);

        $notifications = collect($paginator->items())
            ->map(fn (NotificationOutbox $row): array => $this->serializeNotification($row))
            ->values();

        return response()->json([
            'success' => true,
            'message' => 'Notifications retrieved successfully.',
            'data' => [
                'unread_count' => $this->countUnread((string) $user->id),
                'notifications' => $notifications,
                'pagination' => [
                    'current_page' => $paginator->currentPage(),
                    'per_page' => $paginator->perPage(),
                    'total' => $paginator->total(),
                    'last_page' => $paginator->lastPage(),
                ],
            ],
        ]);
    }

    /**
     * POST /api/v1/notifications/{id}/read
     */
    public function markRead(Request $request, string $id): JsonResponse
    {
        $user = $request->user();

        if (! Str::isUuid($id)) {
            return response()->json(['success' => false, 'message' => 'Invalid notification identifier.'], 422);
        }

        $row = NotificationOutbox::query()
            ->where('id', $id)
            ->where('user_id', $user->id)
            ->where('channel', 'in_app')
            ->first();

        if ($row === null) {
            return response()->json(['success' => false, 'message' => 'Notification not found.'], 404);
        }

        $meta = is_array($row->metadata) ? $row->metadata : [];
        if (empty($meta['read_at'])) {
            $meta['read_at'] = now()->toIso8601String();
            $row->metadata = $meta;
            $row->save();
        }

        return response()->json([
            'success' => true,
            'message' => 'Notification marked as read.',
            'data' => [
                'unread_count' => $this->countUnread((string) $user->id),
            ],
        ]);
    }

    /**
     * POST /api/v1/notifications/read-all
     */
    public function markAllRead(Request $request): JsonResponse
    {
        $user = $request->user();
        $now = now()->toIso8601String();

        NotificationOutbox::query()
            ->where('user_id', $user->id)
            ->where('channel', 'in_app')
            ->get()
            ->each(static function (NotificationOutbox $row) use ($now): void {
                $meta = is_array($row->metadata) ? $row->metadata : [];
                if (empty($meta['read_at'])) {
                    $meta['read_at'] = $now;
                    $row->metadata = $meta;
                    $row->save();
                }
            });

        return response()->json([
            'success' => true,
            'message' => 'All notifications marked as read.',
            'data' => [
                'unread_count' => 0,
            ],
        ]);
    }

    /**
     * POST /api/v1/notifications/push-token
     */
    public function registerPushToken(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'token' => ['required', 'string', 'min:10', 'max:255'],
            'platform' => ['nullable', 'string', 'max:32'],
        ]);

        $user = $request->user();
        $key = $this->pushTokenCacheKey((string) $user->id);
        $tokens = Cache::get($key, []);
        if (! is_array($tokens)) {
            $tokens = [];
        }

        $tokens[$validated['token']] = [
            'token' => $validated['token'],
            'platform' => $validated['platform'] ?? 'unknown',
            'updated_at' => now()->toIso8601String(),
        ];

        Cache::forever($key, $tokens);

        return response()->json([
            'success' => true,
            'message' => 'Push notification token registered.',
        ]);
    }

    /**
     * DELETE /api/v1/notifications/push-token
     */
    public function unregisterPushToken(Request $request): JsonResponse
    {
        $user = $request->user();
        $token = $request->input('token');
        $key = $this->pushTokenCacheKey((string) $user->id);

        if (is_string($token) && trim($token) !== '') {
            $tokens = Cache::get($key, []);
            if (is_array($tokens)) {
                unset($tokens[$token]);
                Cache::forever($key, $tokens);
            }
        } else {
            Cache::forget($key);
        }

        return response()->json([
            'success' => true,
            'message' => 'Push notification token removed.',
        ]);
    }
}
