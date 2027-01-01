<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\User;
use App\Services\Auth\TransactionPinService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;

class TransactionPinController extends Controller
{
    public function __construct(
        private readonly TransactionPinService $pinService,
    ) {}

    /**
     * POST /api/v1/auth/transaction-pin
     *
     * Set or update the authenticated user's 4-digit transaction PIN.
     */
    public function upsert(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'current_pin' => ['nullable', 'string', 'regex:/^\d{4}$/'],
            'pin' => ['required', 'string', 'regex:/^\d{4}$/', 'confirmed'],
        ], [
            'current_pin.regex' => 'Current transaction PIN must be exactly 4 digits.',
            'pin.regex' => 'Transaction PIN must be exactly 4 digits.',
        ]);

        $hasExistingPin = $this->pinService->hasPin($user);

        if ($hasExistingPin) {
            $currentPin = (string) ($validated['current_pin'] ?? '');
            if ($currentPin === '') {
                return response()->json([
                    'success' => false,
                    'message' => 'Current 4-digit transaction PIN is required.',
                    'reason' => 'current_pin_required',
                ], 422);
            }

            if (! Hash::check($currentPin, (string) $user->transaction_pin_hash)) {
                return response()->json([
                    'success' => false,
                    'message' => 'Current transaction PIN is incorrect.',
                    'reason' => 'invalid_current_pin',
                ], 422);
            }
        }

        $user->forceFill([
            'transaction_pin_hash' => Hash::make((string) $validated['pin']),
        ])->save();

        $this->pinService->clearFailedAttempts($user);

        AuditLog::create([
            'actor_id' => $user->id,
            'action' => $hasExistingPin
                ? 'auth.transaction_pin_updated'
                : 'auth.transaction_pin_set',
            'entity_type' => 'user',
            'entity_id' => $user->id,
            'new_values' => [
                'transaction_pin_set' => true,
            ],
        ]);

        return response()->json([
            'success' => true,
            'message' => $hasExistingPin
                ? 'Transaction PIN updated successfully.'
                : 'Transaction PIN set successfully.',
            'data' => [
                'transaction_pin_set' => true,
            ],
        ]);
    }

    /**
     * POST /api/v1/auth/transaction-pin/verify
     *
     * Verify the authenticated user's 4-digit transaction PIN with 5-attempt / 15-minute lockout.
     */
    public function verify(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $validated = $request->validate([
            'pin' => ['required', 'string', 'regex:/^\d{4}$/'],
        ], [
            'pin.regex' => 'Transaction PIN must be exactly 4 digits.',
        ]);

        if ($errorResponse = $this->pinService->verifyForUser($user, (string) $validated['pin'])) {
            return $errorResponse;
        }

        return response()->json([
            'success' => true,
            'message' => 'Transaction PIN verified.',
            'data' => [
                'verified' => true,
            ],
        ]);
    }
}
