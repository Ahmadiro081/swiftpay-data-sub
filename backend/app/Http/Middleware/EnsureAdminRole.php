<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Server-side administrator authorization guard.
 *
 * Strictly verifies the authenticated user's persisted role from the database
 * (never trusting client-supplied role parameters or headers).
 */
class EnsureAdminRole
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();

        if ($user === null) {
            return response()->json([
                'success' => false,
                'message' => 'Unauthenticated.',
            ], 401);
        }

        if (! \in_array(strtolower(trim((string) $user->role)), ['admin', 'super_admin'], true)) {
            return response()->json([
                'success' => false,
                'message' => 'Administrator privileges are required to access this resource.',
                'reason' => 'admin_role_required',
            ], 403);
        }

        return $next($request);
    }
}
