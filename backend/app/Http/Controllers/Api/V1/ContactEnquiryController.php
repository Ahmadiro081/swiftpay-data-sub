<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\ContactEnquiry;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class ContactEnquiryController extends Controller
{
    private const ALLOWED_TOPICS = [
        'Customer Support',
        'Reseller Onboarding',
        'API Partnership',
        'General Enquiry',
    ];

    /**
     * POST /api/v1/public/contact
     */
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'full_name' => ['required', 'string', 'min:2', 'max:120'],
            'email' => ['required', 'string', 'email:rfc', 'max:190'],
            'phone' => ['required', 'string', 'min:7', 'max:32'],
            'topic' => ['required', 'string', Rule::in(self::ALLOWED_TOPICS)],
            'message' => ['required', 'string', 'min:12', 'max:2000'],
        ]);

        $reference = 'ENQ-' . now()->format('Ymd') . '-' . strtoupper(Str::random(6));

        $enquiry = ContactEnquiry::create([
            'reference' => $reference,
            'full_name' => trim($validated['full_name']),
            'email' => strtolower(trim($validated['email'])),
            'phone' => trim($validated['phone']),
            'topic' => trim($validated['topic']),
            'message' => trim($validated['message']),
            'status' => ContactEnquiry::STATUS_NEW,
            'ip_address' => $request->ip(),
            'user_agent' => Str::limit((string) ($request->userAgent() ?? ''), 255, ''),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Your enquiry has been received. Our support team will respond shortly.',
            'data' => [
                'id' => (string) $enquiry->id,
                'reference' => $enquiry->reference,
                'status' => $enquiry->status,
                'created_at' => $enquiry->created_at?->toIso8601String(),
            ],
        ], 201);
    }
}
