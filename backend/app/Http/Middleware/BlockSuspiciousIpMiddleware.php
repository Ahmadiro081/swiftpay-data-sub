<?php

namespace App\Http\Middleware;

use App\Services\Security\IpBlockService;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

class BlockSuspiciousIpMiddleware
{
    public function __construct(
        private readonly IpBlockService $ipBlockService,
    ) {}

    public function handle(Request $request, Closure $next): Response
    {
        try {
            $clientIp = $request->ip();

            if (is_string($clientIp) && $clientIp !== '' && $this->ipBlockService->isBlocked($clientIp)) {
                return response()->json([
                    'success' => false,
                    'message' => 'Access temporarily restricted.',
                ], 403);
            }
        } catch (Throwable $e) {
            Log::warning('IP block middleware check failed; allowing request.', [
                'error' => substr($e->getMessage(), 0, 200),
            ]);
        }

        return $next($request);
    }
}
