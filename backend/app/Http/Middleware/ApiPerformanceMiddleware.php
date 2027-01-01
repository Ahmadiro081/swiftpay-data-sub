<?php

namespace App\Http\Middleware;

use App\Services\Operations\PerformanceMonitoringService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

class ApiPerformanceMiddleware
{
    public function __construct(
        private readonly ?PerformanceMonitoringService $performanceMonitoringService = null,
    ) {}

    public function handle(Request $request, Closure $next): Response
    {
        $startedAtNs = hrtime(true);
        $response = $next($request);
        $durationMs = (int) round((hrtime(true) - $startedAtNs) / 1_000_000);

        try {
            $service = $this->performanceMonitoringService ?? app(PerformanceMonitoringService::class);
            $routeUri = $request->route()?->uri() ?? 'unmatched';
            $service->recordApiMetric(
                method: $request->method(),
                routeUri: is_string($routeUri) ? $routeUri : 'unmatched',
                statusCode: $response->getStatusCode(),
                durationMs: $durationMs,
            );
        } catch (Throwable) {
            // Never interrupt API responses if monitoring fails.
        }

        return $response;
    }
}
