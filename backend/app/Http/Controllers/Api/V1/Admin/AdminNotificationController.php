<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\NotificationOutbox;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AdminNotificationController extends Controller
{
    /**
     * @return array<int, array<string, mixed>>
     */
    private function defaultTemplates(): array
    {
        return [
            [
                'key' => 'wallet_funding_update',
                'label' => 'Wallet Funding Update',
                'title' => 'Wallet Funding Notice',
                'message' => 'Your SwiftPay Data Sub wallet funding channels are active and available for instant top-ups.',
                'action_url' => '/dashboard/wallet',
            ],
            [
                'key' => 'network_service_notice',
                'label' => 'Network Service Notice',
                'title' => 'VTU Network Update',
                'message' => 'All MTN, Airtel, Glo, and 9mobile data plans are currently delivering normally.',
                'action_url' => '/dashboard/buy-data',
            ],
            [
                'key' => 'reseller_pricing_notice',
                'label' => 'Reseller Pricing Update',
                'title' => 'Wholesale Pricing Update',
                'message' => 'Updated wholesale data pricing is now live in your Reseller Portal.',
                'action_url' => '/reseller/pricing',
            ],
        ];
    }

    /**
     * GET /api/v1/admin/notifications
     */
    public function index(Request $request): JsonResponse
    {
        $actor = $request->user();
        $canAnnounce = strtolower((string) ($actor->role ?? '')) === 'super_admin';

        $recipients = User::query()
            ->select(['id', 'full_name', 'email', 'role'])
            ->orderBy('full_name')
            ->limit(200)
            ->get()
            ->map(static fn (User $u): array => [
                'id' => (string) $u->id,
                'full_name' => (string) $u->full_name,
                'email' => (string) $u->email,
                'role' => (string) $u->role,
            ])
            ->values();

        $recent = NotificationOutbox::query()
            ->with('user:id,full_name,role')
            ->where('channel', 'in_app')
            ->orderByDesc('created_at')
            ->limit(30)
            ->get()
            ->map(static function (NotificationOutbox $row): array {
                $meta = is_array($row->metadata) ? $row->metadata : [];
                return [
                    'id' => (string) $row->id,
                    'audience' => (string) ($meta['audience'] ?? 'user'),
                    'title' => (string) ($row->subject ?: 'Notification'),
                    'message' => (string) ($row->payload ?: ''),
                    'recipient_name' => $row->user?->full_name ? (string) $row->user->full_name : ($meta['recipient_label'] ?? null),
                    'recipient_role' => $row->user?->role ? (string) $row->user->role : null,
                    'sender_name' => isset($meta['sender_name']) ? (string) $meta['sender_name'] : null,
                    'channels' => is_array($meta['channels'] ?? null) ? array_values($meta['channels']) : ['in_app'],
                    'created_at' => $row->created_at?->toIso8601String(),
                ];
            })
            ->values();

        return response()->json([
            'success' => true,
            'message' => 'Admin notification console loaded.',
            'data' => [
                'templates' => $this->defaultTemplates(),
                'recipients' => $recipients,
                'recent_notifications' => $recent,
                'can_send_announcement' => $canAnnounce,
                'email_provider' => (string) config('services.email_notifications.driver', env('EMAIL_NOTIFICATION_PROVIDER_DRIVER', 'log')),
            ],
        ]);
    }

    /**
     * POST /api/v1/admin/notifications/send
     */
    public function send(Request $request): JsonResponse
    {
        $actor = $request->user();
        $validated = $request->validate([
            'audience' => ['required', 'string', Rule::in(['user', 'group', 'announcement'])],
            'user_id' => ['nullable', 'string'],
            'group' => ['nullable', 'string', Rule::in(['customers', 'resellers'])],
            'template_key' => ['nullable', 'string', 'max:64'],
            'title' => ['required', 'string', 'min:2', 'max:160'],
            'message' => ['required', 'string', 'min:4', 'max:2000'],
            'action_url' => ['nullable', 'string', 'max:255'],
            'send_push' => ['nullable', 'boolean'],
            'send_email' => ['nullable', 'boolean'],
        ]);

        if ($validated['audience'] === 'announcement' && strtolower((string) ($actor->role ?? '')) !== 'super_admin') {
            return response()->json([
                'success' => false,
                'message' => 'Only Super Admins can broadcast platform-wide announcements.',
            ], 403);
        }

        $targets = collect();
        if ($validated['audience'] === 'user') {
            $userId = (string) ($validated['user_id'] ?? '');
            if (! Str::isUuid($userId)) {
                return response()->json(['success' => false, 'message' => 'Select a valid recipient user.'], 422);
            }
            $target = User::query()->where('id', $userId)->first();
            if ($target === null) {
                return response()->json(['success' => false, 'message' => 'Recipient user not found.'], 404);
            }
            $targets = collect([$target]);
        } elseif ($validated['audience'] === 'group') {
            $role = ($validated['group'] ?? 'customers') === 'resellers' ? 'reseller' : 'customer';
            $targets = User::query()->whereRaw('LOWER(role) = ?', [$role])->get();
        } else {
            $targets = User::query()->get();
        }

        $channels = ['in_app'];
        if (! empty($validated['send_push'])) {
            $channels[] = 'push';
        }
        if (! empty($validated['send_email'])) {
            $channels[] = 'email';
        }

        $sentCount = 0;
        foreach ($targets as $recipient) {
            NotificationOutbox::query()->create([
                'reference' => 'NTF-' . strtoupper(Str::random(10)),
                'idempotency_key' => 'admin-ntf-' . Str::uuid(),
                'user_id' => $recipient->id,
                'channel' => 'in_app',
                'event_type' => 'admin_notification',
                'recipient' => (string) $recipient->email,
                'recipient_masked' => (string) $recipient->email,
                'subject' => trim($validated['title']),
                'payload' => trim($validated['message']),
                'is_sensitive' => false,
                'status' => 'sent',
                'provider_name' => 'in_app',
                'sent_at' => now(),
                'metadata' => [
                    'audience' => $validated['audience'],
                    'template_key' => $validated['template_key'] ?? null,
                    'action_url' => $validated['action_url'] ?? null,
                    'channels' => $channels,
                    'sender_id' => (string) $actor->id,
                    'sender_name' => (string) $actor->full_name,
                    'read_at' => null,
                ],
            ]);
            $sentCount++;
        }

        AuditLog::query()->create([
            'actor_id' => $actor->id,
            'action' => 'admin.notification.sent',
            'entity_type' => 'notification',
            'new_values' => [
                'audience' => $validated['audience'],
                'group' => $validated['group'] ?? null,
                'title' => trim($validated['title']),
                'recipient_count' => $sentCount,
                'channels' => $channels,
            ],
            'ip_address' => $request->ip(),
            'user_agent' => $request->userAgent(),
        ]);

        return response()->json([
            'success' => true,
            'message' => "Notification sent to {$sentCount} recipient" . ($sentCount === 1 ? '' : 's') . '.',
            'data' => [
                'sent_count' => $sentCount,
            ],
        ]);
    }
}
