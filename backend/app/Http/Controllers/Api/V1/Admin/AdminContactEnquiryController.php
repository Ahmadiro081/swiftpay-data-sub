<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\ContactEnquiry;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AdminContactEnquiryController extends Controller
{
    /**
     * GET /api/v1/admin/contact-enquiries
     */
    public function index(Request $request): JsonResponse
    {
        $status = $request->query('status');
        $query = ContactEnquiry::query()->orderByDesc('created_at');

        if (is_string($status) && in_array($status, ContactEnquiry::SUPPORTED_STATUSES, true)) {
            $query->where('status', $status);
        }

        $items = $query->limit(100)->get()->map(fn (ContactEnquiry $e): array => [
            'id' => (string) $e->id,
            'reference' => $e->reference,
            'full_name' => $e->full_name,
            'email' => $e->email,
            'phone' => $e->phone,
            'topic' => $e->topic,
            'message' => $e->message,
            'status' => $e->status,
            'reviewed_at' => $e->reviewed_at?->toIso8601String(),
            'created_at' => $e->created_at?->toIso8601String(),
        ])->values();

        return response()->json([
            'success' => true,
            'message' => 'Public contact enquiries retrieved.',
            'data' => [
                'items' => $items,
            ],
        ]);
    }

    /**
     * PATCH /api/v1/admin/contact-enquiries/{id}/status
     */
    public function updateStatus(Request $request, string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return response()->json(['success' => false, 'message' => 'Invalid enquiry ID.'], 422);
        }

        $enquiry = ContactEnquiry::query()->find($id);
        if ($enquiry === null) {
            return response()->json(['success' => false, 'message' => 'Contact enquiry not found.'], 404);
        }

        $validated = $request->validate([
            'status' => ['required', 'string', Rule::in(ContactEnquiry::SUPPORTED_STATUSES)],
        ]);

        $enquiry->status = $validated['status'];
        $enquiry->reviewed_by = $request->user()?->id;
        $enquiry->reviewed_at = now();
        $enquiry->save();

        return response()->json([
            'success' => true,
            'message' => 'Enquiry status updated.',
            'data' => [
                'id' => (string) $enquiry->id,
                'reference' => $enquiry->reference,
                'status' => $enquiry->status,
                'reviewed_at' => $enquiry->reviewed_at?->toIso8601String(),
            ],
        ]);
    }
}
