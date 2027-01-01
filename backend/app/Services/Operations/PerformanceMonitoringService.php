<?php

namespace App\Services\Operations;

use App\Models\PerformanceMetricBucket;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Throwable;

class PerformanceMonitoringService
{
    public const DEFAULT_SLOW_THRESHOLD_MS = 500;
    public const DEFAULT_RETENTION_DAYS = 14;

    public function __construct(
        private readonly OperationalMonitoringService $operationalMonitoringService,
    ) {}

    public function isEnabled(): bool
    {
        return (bool) config('operations.monitoring.enabled', true);
    }

    public function slowThresholdMs(): int
    {
        return max(50, (int) config('operations.monitoring.slow_request_threshold_ms', self::DEFAULT_SLOW_THRESHOLD_MS));
    }

    /**
     * Record API route telemetry only when a request is slow or returns an error status (4xx/5xx/429).
     * Fast successful (2xx/3xx) requests are intentionally skipped to avoid unnecessary DB writes.
     */
    public function recordApiMetric(string $method, string $routeUri, int $statusCode, int $durationMs): void
    {
        if (! $this->isEnabled()) {
            return;
        }

        $safeDuration = max(0, $durationMs);
        $isSlow = $safeDuration >= $this->slowThresholdMs();
        $is429 = $statusCode === 429;
        $is4xx = $statusCode >= 400 && $statusCode < 500;
        $is5xx = $statusCode >= 500;

        if (! $isSlow && ! $is4xx && ! $is5xx) {
            return;
        }

        $cleanUri = ltrim(trim($routeUri), '/');
        if ($cleanUri === '') {
            $cleanUri = 'unmatched';
        }
        $metricKey = substr(strtoupper(trim($method)) . ' ' . $cleanUri, 0, 120);

        $this->incrementBucket(
            metricType: PerformanceMetricBucket::TYPE_API_ROUTE,
            metricKey: $metricKey,
            totalIncrement: 1,
            slowIncrement: $isSlow ? 1 : 0,
            error4xxIncrement: $is4xx ? 1 : 0,
            error5xxIncrement: $is5xx ? 1 : 0,
            rateLimited429Increment: $is429 ? 1 : 0,
            failureIncrement: $is5xx ? 1 : 0,
            durationMs: $safeDuration,
        );
    }

    public function recordExternalServiceCall(string $service, int $durationMs, bool $failed): void
    {
        if (! $this->isEnabled()) {
            return;
        }

        $cleanService = strtolower(trim($service));
        if ($cleanService === '') {
            return;
        }

        $safeDuration = max(0, $durationMs);
        $isSlow = $safeDuration >= $this->slowThresholdMs();

        $this->incrementBucket(
            metricType: PerformanceMetricBucket::TYPE_EXTERNAL_SERVICE,
            metricKey: substr($cleanService, 0, 120),
            totalIncrement: 1,
            slowIncrement: $isSlow ? 1 : 0,
            error4xxIncrement: 0,
            error5xxIncrement: 0,
            rateLimited429Increment: 0,
            failureIncrement: $failed ? 1 : 0,
            durationMs: $safeDuration,
        );
    }

    /**
     * Privacy-safe queue statistics without exposing job payloads, credentials, or customer PII.
     *
     * @return array<string, mixed>
     */
    public function queueStats(): array
    {
        $pendingJobs = 0;
        $failedJobs = 0;
        $latestFailedAt = [];

        if (Schema::hasTable('jobs')) {
            $pendingJobs = (int) DB::table('jobs')->count();
        }

        if (Schema::hasTable('failed_jobs')) {
            $failedJobs = (int) DB::table('failed_jobs')->count();
            $latestFailedAt = DB::table('failed_jobs')
                ->orderByDesc('failed_at')
                ->limit(5)
                ->pluck('failed_at')
                ->map(static fn (mixed $ts): string => CarbonImmutable::parse((string) $ts)->toIso8601String())
                ->values()
                ->all();
        }

        return [
            'pending_jobs' => $pendingJobs,
            'failed_jobs' => $failedJobs,
            'latest_failed_at' => $latestFailedAt,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function overview(int $windowHours = 24): array
    {
        $hours = max(1, min(168, $windowHours));
        $since = now()->subHours($hours)->startOfHour();

        $apiTotals = [
            'flagged_requests' => 0,
            'slow_requests' => 0,
            'error_4xx' => 0,
            'error_5xx' => 0,
            'rate_limited_429' => 0,
            'max_duration_ms' => 0,
        ];
        $apiRoutes = [];
        $externalServices = [];

        if (Schema::hasTable('performance_metric_buckets')) {
            $apiAgg = PerformanceMetricBucket::query()
                ->where('metric_type', PerformanceMetricBucket::TYPE_API_ROUTE)
                ->where('bucket_hour', '>=', $since)
                ->selectRaw('
                    COALESCE(SUM(total_count), 0) as flagged_requests,
                    COALESCE(SUM(slow_count), 0) as slow_requests,
                    COALESCE(SUM(error_4xx_count), 0) as error_4xx,
                    COALESCE(SUM(error_5xx_count), 0) as error_5xx,
                    COALESCE(SUM(rate_limited_429_count), 0) as rate_limited_429,
                    COALESCE(MAX(max_duration_ms), 0) as max_duration_ms
                ')
                ->first();

            if ($apiAgg !== null) {
                $apiTotals = [
                    'flagged_requests' => (int) $apiAgg->getAttribute('flagged_requests'),
                    'slow_requests' => (int) $apiAgg->getAttribute('slow_requests'),
                    'error_4xx' => (int) $apiAgg->getAttribute('error_4xx'),
                    'error_5xx' => (int) $apiAgg->getAttribute('error_5xx'),
                    'rate_limited_429' => (int) $apiAgg->getAttribute('rate_limited_429'),
                    'max_duration_ms' => (int) $apiAgg->getAttribute('max_duration_ms'),
                ];
            }

            $apiRoutes = PerformanceMetricBucket::query()
                ->where('metric_type', PerformanceMetricBucket::TYPE_API_ROUTE)
                ->where('bucket_hour', '>=', $since)
                ->selectRaw('
                    metric_key,
                    SUM(total_count) as flagged_requests,
                    SUM(slow_count) as slow_requests,
                    SUM(error_4xx_count) as error_4xx,
                    SUM(error_5xx_count) as error_5xx,
                    SUM(rate_limited_429_count) as rate_limited_429,
                    MAX(max_duration_ms) as max_duration_ms
                ')
                ->groupBy('metric_key')
                ->orderByDesc('flagged_requests')
                ->limit(15)
                ->get()
                ->map(static fn (PerformanceMetricBucket $row): array => [
                    'route' => (string) $row->metric_key,
                    'flagged_requests' => (int) $row->getAttribute('flagged_requests'),
                    'slow_requests' => (int) $row->getAttribute('slow_requests'),
                    'error_4xx' => (int) $row->getAttribute('error_4xx'),
                    'error_5xx' => (int) $row->getAttribute('error_5xx'),
                    'rate_limited_429' => (int) $row->getAttribute('rate_limited_429'),
                    'max_duration_ms' => (int) $row->getAttribute('max_duration_ms'),
                ])
                ->values()
                ->all();

            $externalServices = PerformanceMetricBucket::query()
                ->where('metric_type', PerformanceMetricBucket::TYPE_EXTERNAL_SERVICE)
                ->where('bucket_hour', '>=', $since)
                ->selectRaw('
                    metric_key,
                    SUM(total_count) as total_calls,
                    SUM(failure_count) as failure_count,
                    SUM(slow_count) as slow_count,
                    SUM(total_duration_ms) as total_duration_ms,
                    MAX(max_duration_ms) as max_duration_ms
                ')
                ->groupBy('metric_key')
                ->orderBy('metric_key')
                ->get()
                ->map(static function (PerformanceMetricBucket $row): array {
                    $calls = (int) $row->getAttribute('total_calls');
                    $totalDuration = (int) $row->getAttribute('total_duration_ms');

                    return [
                        'service' => (string) $row->metric_key,
                        'total_calls' => $calls,
                        'failure_count' => (int) $row->getAttribute('failure_count'),
                        'slow_count' => (int) $row->getAttribute('slow_count'),
                        'avg_duration_ms' => $calls > 0 ? (int) round($totalDuration / $calls) : 0,
                        'max_duration_ms' => (int) $row->getAttribute('max_duration_ms'),
                    ];
                })
                ->values()
                ->all();
        }

        return [
            'generated_at' => now()->toIso8601String(),
            'window_hours' => $hours,
            'slow_request_threshold_ms' => $this->slowThresholdMs(),
            'api' => array_merge($apiTotals, [
                'routes' => $apiRoutes,
            ]),
            'external_services' => $externalServices,
            'queue' => $this->queueStats(),
            'operations' => $this->operationalMonitoringService->snapshot(),
        ];
    }

    public function pruneExpiredBuckets(int $batchSize = 500): int
    {
        if (! Schema::hasTable('performance_metric_buckets')) {
            return 0;
        }

        $retentionDays = max(1, (int) config('operations.monitoring.metric_retention_days', self::DEFAULT_RETENTION_DAYS));
        $cutoff = now()->subDays($retentionDays)->startOfHour();

        $ids = PerformanceMetricBucket::query()
            ->where('bucket_hour', '<', $cutoff)
            ->orderBy('bucket_hour')
            ->limit(max(1, $batchSize))
            ->pluck('id');

        if ($ids->isEmpty()) {
            return 0;
        }

        return PerformanceMetricBucket::query()->whereIn('id', $ids)->delete();
    }

    private function incrementBucket(
        string $metricType,
        string $metricKey,
        int $totalIncrement,
        int $slowIncrement,
        int $error4xxIncrement,
        int $error5xxIncrement,
        int $rateLimited429Increment,
        int $failureIncrement,
        int $durationMs,
    ): void {
        try {
            if (! Schema::hasTable('performance_metric_buckets')) {
                return;
            }

            $bucketHour = now()->startOfHour();

            DB::transaction(function () use (
                $bucketHour,
                $metricType,
                $metricKey,
                $totalIncrement,
                $slowIncrement,
                $error4xxIncrement,
                $error5xxIncrement,
                $rateLimited429Increment,
                $failureIncrement,
                $durationMs,
            ): void {
                $existing = PerformanceMetricBucket::query()
                    ->where('bucket_hour', $bucketHour)
                    ->where('metric_type', $metricType)
                    ->where('metric_key', $metricKey)
                    ->first();

                if ($existing === null) {
                    PerformanceMetricBucket::create([
                        'bucket_hour' => $bucketHour,
                        'metric_type' => $metricType,
                        'metric_key' => $metricKey,
                        'total_count' => $totalIncrement,
                        'slow_count' => $slowIncrement,
                        'error_4xx_count' => $error4xxIncrement,
                        'error_5xx_count' => $error5xxIncrement,
                        'rate_limited_429_count' => $rateLimited429Increment,
                        'failure_count' => $failureIncrement,
                        'total_duration_ms' => $durationMs,
                        'max_duration_ms' => $durationMs,
                    ]);

                    return;
                }

                $existing->update([
                    'total_count' => $existing->total_count + $totalIncrement,
                    'slow_count' => $existing->slow_count + $slowIncrement,
                    'error_4xx_count' => $existing->error_4xx_count + $error4xxIncrement,
                    'error_5xx_count' => $existing->error_5xx_count + $error5xxIncrement,
                    'rate_limited_429_count' => $existing->rate_limited_429_count + $rateLimited429Increment,
                    'failure_count' => $existing->failure_count + $failureIncrement,
                    'total_duration_ms' => $existing->total_duration_ms + $durationMs,
                    'max_duration_ms' => max($existing->max_duration_ms, $durationMs),
                ]);
            });
        } catch (Throwable $e) {
            Log::warning('Performance metric recording failed without interrupting operation.', [
                'metric_type' => $metricType,
                'metric_key' => $metricKey,
                'error' => substr($e->getMessage(), 0, 200),
            ]);
        }
    }
}
