<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\SupportTicket;
use App\Models\TicketMessage;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AdminTicketController extends Controller
{
    /**
     * GET /api/v1/admin/tickets
     */
    public function index(Request $request): JsonResponse
    {
        $perPage = max(1, min(100, (int) $request->query('per_page', 50)));
        $status = $request->query('status');

        $query = SupportTicket::query()
            ->with('user:id,full_name,email,phone,role')
            ->orderByDesc('updated_at');

        if (is_string($status) && trim($status) !== '') {
            $query->where('status', strtolower(trim($status)));
        }

        $paginator = $query->paginate($perPage);
        $items = collect($paginator->items())
            ->map(fn (SupportTicket $ticket): array => $this->serializeTicket($ticket))
            ->values();

        return response()->json([
            'success' => true,
            'message' => 'Support tickets retrieved successfully.',
            'data' => [
                'items' => $items,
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
     * GET /api/v1/admin/tickets/{id}
     */
    public function show(string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json(['success' => false, 'message' => 'Invalid ticket identifier.'], 422);
        }

        $ticket = SupportTicket::query()
            ->with('user:id,full_name,email,phone,role')
            ->where('id', $id)
            ->first();

        if ($ticket === null) {
            return response()->json(['success' => false, 'message' => 'Support ticket not found.'], 404);
        }

        $messages = TicketMessage::query()
            ->with('user:id,full_name,role')
            ->where('ticket_id', $ticket->id)
            ->orderBy('created_at')
            ->get()
            ->map(static fn (TicketMessage $msg): array => [
                'id' => (string) $msg->id,
                'message' => (string) $msg->message,
                'is_staff' => in_array(strtolower((string) ($msg->user?->role ?? '')), ['admin', 'super_admin'], true),
                'sender' => $msg->user ? [
                    'full_name' => (string) $msg->user->full_name,
                    'role' => (string) $msg->user->role,
                ] : null,
                'created_at' => $msg->created_at?->toIso8601String(),
            ])
            ->values();

        return response()->json([
            'success' => true,
            'data' => [
                'ticket' => $this->serializeTicket($ticket),
                'messages' => $messages,
            ],
        ]);
    }

    /**
     * PATCH /api/v1/admin/tickets/{id}/status
     */
    public function updateStatus(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json(['success' => false, 'message' => 'Invalid ticket identifier.'], 422);
        }

        $validated = $request->validate([
            'status' => ['required', 'string', Rule::in(SupportTicket::SUPPORTED_STATUSES)],
            'message' => ['nullable', 'string', 'max:2000'],
        ]);

        $ticket = SupportTicket::query()->where('id', $id)->first();
        if ($ticket === null) {
            return response()->json(['success' => false, 'message' => 'Support ticket not found.'], 404);
        }

        $oldStatus = (string) $ticket->status;
        $ticket->status = $validated['status'];
        $ticket->save();

        if (isset($validated['message']) && trim((string) $validated['message']) !== '') {
            $replyText = trim((string) $validated['message']);
            $ticketMessage = TicketMessage::create([
                'ticket_id' => $ticket->id,
                'user_id' => $request->user()->id,
                'message' => $replyText,
            ]);

            try {
                $ticket->loadMissing('user:id,full_name,email,email_verified_at');
                $owner = $ticket->user;
                if ($owner !== null && $owner->email_verified_at !== null && trim((string) $owner->email) !== '') {
                    $frontendOrigin = \App\Services\Notifications\Email\BrandedEmailTemplate::frontendOrigin();
                    $htmlBody = \App\Services\Notifications\Email\BrandedEmailTemplate::render([
                        'heading' => 'Support ticket reply',
                        'preheader' => "New reply on ticket: {$ticket->subject}",
                        'greeting' => 'Hello ' . ($owner->full_name ?: 'Customer') . ',',
                        'paragraphs' => [
                            "Our support team replied to your ticket ({$ticket->subject}):",
                            $replyText,
                        ],
                        'details' => [
                            ['label' => 'Subject', 'value' => (string) $ticket->subject],
                            ['label' => 'Status', 'value' => ucfirst(str_replace('_', ' ', (string) $ticket->status))],
                        ],
                        'ctaLabel' => 'View Support Ticket',
                        'ctaUrl' => "{$frontendOrigin}/dashboard/support",
                    ]);
                    app(\App\Services\Notifications\NotificationOutboxService::class)->enqueue(
                        channel: \App\Models\NotificationOutbox::CHANNEL_EMAIL,
                        eventType: 'support_ticket_reply',
                        recipient: trim((string) $owner->email),
                        payload: [
                            'text_body' => "Hello {$owner->full_name}, our support team replied to your ticket ({$ticket->subject}): {$replyText}",
                            'html_body' => $htmlBody,
                        ],
                        idempotencyKey: 'ntf:email:ticket_reply:' . $ticket->id . ':' . $ticketMessage->id,
                        user: $owner,
                        subject: "Support ticket reply: {$ticket->subject}",
                        relatedEntityType: 'support_ticket',
                        relatedEntityId: (string) $ticket->id,
                    );
                }
            } catch (\Throwable) {
                // Best-effort ticket reply email; never fail admin ticket update.
            }
        }

        AuditLog::create([
            'actor_id' => $request->user()->id,
            'action' => 'admin.ticket.status_updated',
            'entity_type' => 'support_ticket',
            'entity_id' => $ticket->id,
            'old_values' => ['status' => $oldStatus],
            'new_values' => ['status' => $ticket->status],
            'ip_address' => $request->ip(),
            'user_agent' => Str::limit((string) $request->userAgent(), 255, ''),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Support ticket updated successfully.',
            'data' => [
                'ticket' => $this->serializeTicket($ticket->fresh('user:id,full_name,email,phone,role')),
            ],
        ]);
    }

    private function serializeTicket(SupportTicket $ticket): array
    {
        $userPayload = $ticket->user ? [
            'id' => (string) $ticket->user->id,
            'full_name' => (string) $ticket->user->full_name,
            'email' => (string) $ticket->user->email,
            'role' => (string) $ticket->user->role,
        ] : null;

        return [
            'id' => (string) $ticket->id,
            'ticket_number' => 'TKT-' . strtoupper(substr(str_replace('-', '', (string) $ticket->id), 0, 8)),
            'subject' => (string) $ticket->subject,
            'category' => $ticket->category !== null ? (string) $ticket->category : 'General Enquiry',
            'priority' => (string) ($ticket->priority ?? 'normal'),
            'status' => (string) $ticket->status,
            'user' => $userPayload,
            'customer' => $userPayload,
            'created_at' => $ticket->created_at?->toIso8601String(),
            'updated_at' => $ticket->updated_at?->toIso8601String(),
        ];
    }
}
