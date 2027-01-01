<?php

namespace App\Http\Middleware;

use App\Models\User;
use App\Services\Auth\TransactionPinService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class VerifyTransactionPin
{
    public function __construct(
        private readonly TransactionPinService $pinService,
    ) {}

    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        if (! $user instanceof User) {
            return response()->json([
                'success' => false,
                'message' => 'Unauthenticated.',
            ], 401);
        }

        $rawPin = $request->input('transaction_pin');
        $pin = is_string($rawPin) || is_int($rawPin) ? trim((string) $rawPin) : '';

        if (! preg_match('/^\d{4}$/', $pin)) {
            return response()->json([
                'success' => false,
                'message' => 'Enter your 4-digit transaction PIN to authorize this purchase.',
                'reason' => 'transaction_pin_required',
            ], 422);
        }

        if ($errorResponse = $this->pinService->verifyForUser($user, $pin)) {
            return $errorResponse;
        }

        return $next($request);
    }
}
