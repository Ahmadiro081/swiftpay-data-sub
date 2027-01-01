<?php

use App\Http\Middleware\ApiPerformanceMiddleware;
use App\Http\Middleware\BlockSuspiciousIpMiddleware;
use App\Http\Middleware\EnforceIdempotencyKey;
use App\Http\Middleware\EnsureAccountNotSuspended;
use App\Http\Middleware\EnsureAdminRole;
use App\Http\Middleware\EnsurePlatformNotInMaintenance;
use App\Http\Middleware\EnsureSuperAdminRole;
use App\Http\Middleware\SecurityHeadersMiddleware;
use App\Http\Middleware\VerifyTransactionPin;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $trustedProxiesRaw = env('TRUSTED_PROXIES');
        if (is_string($trustedProxiesRaw) && trim($trustedProxiesRaw) !== '') {
            $proxies = array_values(array_filter(array_map(
                static fn (string $ip): string => trim($ip),
                explode(',', $trustedProxiesRaw),
            )));
            if ($proxies !== []) {
                $middleware->trustProxies(at: $proxies);
            }
        }

        $middleware->append(SecurityHeadersMiddleware::class);
        $middleware->api(append: [ApiPerformanceMiddleware::class]);

        $middleware->alias([
            'admin' => EnsureAdminRole::class,
            'super.admin' => EnsureSuperAdminRole::class,
            'idempotency' => EnforceIdempotencyKey::class,
            'ip.not.blocked' => BlockSuspiciousIpMiddleware::class,
            'not.suspended' => EnsureAccountNotSuspended::class,
            'not.maintenance' => EnsurePlatformNotInMaintenance::class,
            'verify.pin' => VerifyTransactionPin::class,
        ]);

        $middleware->redirectGuestsTo(function (Request $request): ?string {
            if ($request->expectsJson() || $request->is('api/*')) {
                return null;
            }

            return Route::has('login') ? route('login') : null;
        });
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(function (Request $request, Throwable $e): bool {
            if ($request->is('api/*')) {
                return true;
            }

            return $request->expectsJson();
        });
    })->create();
