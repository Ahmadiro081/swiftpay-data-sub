<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Laravel\Sanctum\PersonalAccessToken;
use Symfony\Component\HttpFoundation\Response;

class EnsureAccountNotSuspended
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();

        if ($user !== null && strtolower(trim((string) $user->status)) === 'suspended') {
            $currentToken = $user->currentAccessToken();
            if ($currentToken instanceof PersonalAccessToken) {
                $user->tokens()->delete();
            }

            return response()->json([
                'success' => false,
                'message' => 'Your account has been suspended. Contact support.',
                'reason' => 'user_not_eligible',
            ], 403);
        }

        return $next($request);
    }
}
