<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureSuperAdminRole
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

        if (strtolower(trim((string) $user->role)) !== 'super_admin') {
            return response()->json([
                'success' => false,
                'message' => 'Super Admin privileges are required to access this resource.',
                'reason' => 'super_admin_role_required',
            ], 403);
        }

        return $next($request);
    }
}
