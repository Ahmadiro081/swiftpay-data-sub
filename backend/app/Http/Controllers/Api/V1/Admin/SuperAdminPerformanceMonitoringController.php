<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Services\Operations\PerformanceMonitoringService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class SuperAdminPerformanceMonitoringController extends Controller
{
    public function __construct(
        private readonly PerformanceMonitoringService $performanceMonitoringService,
    ) {}

    /**
     * GET /api/v1/admin/monitoring/performance
     *
     * Read-only performance, queue, external gateway, and operational health overview for Super Admins.
     */
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'hours' => ['nullable', 'integer', 'min:1', 'max:168'],
        ]);

        $hours = (int) ($validated['hours'] ?? 24);

        return response()->json([
            'success' => true,
            'message' => 'Performance monitoring overview retrieved successfully.',
            'data' => $this->performanceMonitoringService->overview($hours),
        ]);
    }
}
