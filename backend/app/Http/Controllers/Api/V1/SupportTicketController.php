<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\SupportTicket;
use App\Models\TicketMessage;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class SupportTicketController extends Controller
{
    /**
     * GET /api/v1/tickets
     */
    public function index(Request $request): JsonResponse
    {
        $tickets = SupportTicket::query()
            ->where('user_id', $request->user()->id)
            ->orderByDesc('updated_at')
            ->limit(50)
            ->get()
            ->map(fn (SupportTicket $ticket): array => $this->serializeTicket($ticket))
            ->values();

        return response()->json([
            'success' => true,
            'message' => 'Support tickets retrieved.',
            'data' => [
                'items' => $tickets,
            ],
        ]);
    }

    /**
     * POST /api/v1/tickets
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'subject' => ['required', 'string', 'min:3', 'max:160'],
            'category' => ['nullable', 'string', 'max:80'],
            'priority' => ['nullable', 'string', 'in:low,normal,high,urgent'],
            'message' => ['required', 'string', 'min:5', 'max:2000'],
        ]);

        $user = $request->user();

        $ticket = DB::transaction(function () use ($user, $validated): SupportTicket {
            $ticket = SupportTicket::create([
                'user_id' => $user->id,
                'subject' => trim($validated['subject']),
                'category' => isset($validated['category']) ? trim((string) $validated['category']) : 'General Enquiry',
                'priority' => $validated['priority'] ?? 'normal',
                'status' => SupportTicket::STATUS_OPEN,
            ]);

            TicketMessage::create([
                'ticket_id' => $ticket->id,
                'user_id' => $user->id,
                'message' => trim($validated['message']),
            ]);

            return $ticket;
        });

        return response()->json([
            'success' => true,
            'message' => 'Support ticket submitted successfully.',
            'data' => [
                'ticket' => $this->serializeTicket($ticket),
            ],
        ], 201);
    }

    /**
     * GET /api/v1/tickets/{id}
     */
    public function show(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json(['success' => false, 'message' => 'Invalid ticket ID.'], 422);
        }

        $ticket = SupportTicket::query()
            ->where('id', $id)
            ->where('user_id', $request->user()->id)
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
     * POST /api/v1/tickets/{id}/messages
     */
    public function reply(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json(['success' => false, 'message' => 'Invalid ticket ID.'], 422);
        }

        $validated = $request->validate([
            'message' => ['required', 'string', 'min:2', 'max:2000'],
        ]);

        $ticket = SupportTicket::query()
            ->where('id', $id)
            ->where('user_id', $request->user()->id)
            ->first();

        if ($ticket === null) {
            return response()->json(['success' => false, 'message' => 'Support ticket not found.'], 404);
        }

        $msg = TicketMessage::create([
            'ticket_id' => $ticket->id,
            'user_id' => $request->user()->id,
            'message' => trim($validated['message']),
        ]);

        if ($ticket->status === SupportTicket::STATUS_RESOLVED || $ticket->status === SupportTicket::STATUS_CLOSED) {
            $ticket->status = SupportTicket::STATUS_OPEN;
            $ticket->save();
        } else {
            $ticket->touch();
        }

        return response()->json([
            'success' => true,
            'message' => 'Reply sent.',
            'data' => [
                'message_id' => (string) $msg->id,
                'ticket' => $this->serializeTicket($ticket),
            ],
        ], 201);
    }

    private function serializeTicket(SupportTicket $ticket): array
    {
        return [
            'id' => (string) $ticket->id,
            'ticket_number' => 'TKT-' . strtoupper(substr(str_replace('-', '', (string) $ticket->id), 0, 8)),
            'subject' => (string) $ticket->subject,
            'category' => $ticket->category !== null ? (string) $ticket->category : 'General Enquiry',
            'priority' => (string) ($ticket->priority ?? 'normal'),
            'status' => (string) $ticket->status,
            'created_at' => $ticket->created_at?->toIso8601String(),
            'updated_at' => $ticket->updated_at?->toIso8601String(),
        ];
    }
}
