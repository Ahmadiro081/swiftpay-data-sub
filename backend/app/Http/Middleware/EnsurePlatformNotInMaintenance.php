<?php

namespace App\Http\Middleware;

use App\Services\Operations\PlatformSettingsService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsurePlatformNotInMaintenance
{
    public function __construct(
        private readonly PlatformSettingsService $settingsService,
    ) {}

    public function handle(Request $request, Closure $next): Response
    {
        $settings = $this->settingsService->get();

        if ($settings['maintenance_mode']) {
            return response()->json([
                'success' => false,
                'maintenance_mode' => true,
                'message' => $settings['maintenance_message'],
            ], 503);
        }

        return $next($request);
    }
}
