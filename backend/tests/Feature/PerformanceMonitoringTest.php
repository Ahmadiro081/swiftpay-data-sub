<?php

namespace Tests\Feature;

use App\Models\PerformanceMetricBucket;
use App\Models\User;
use App\Services\Operations\MaintenanceService;
use App\Services\Operations\PerformanceMonitoringService;
use App\Services\Payments\PaystackService;
use App\Services\Vtu\DataSnapProvider;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PerformanceMonitoringTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        $this->assertSame('sqlite', config('database.default'));
        $this->assertSame(':memory:', config('database.connections.sqlite.database'));

        Http::preventStrayRequests();
    }

    private function createUserWithRole(string $role): User
    {
        $suffix = Str::lower(Str::random(8));

        return User::create([
            'full_name' => ucfirst($role) . ' Perf User',
            'email' => "{$role}-perf-{$suffix}@danmusa.test",
            'phone' => '080' . random_int(10000000, 99999999),
            'password' => 'Str0ngPass!23',
            'role' => $role,
            'status' => 'Active',
            'state' => 'Katsina',
            'referral_code' => 'DMS' . strtoupper(Str::random(8)),
        ]);
    }

    public function test_api_skips_fast_success_and_records_slow_4xx_5xx_and_429_in_hourly_buckets(): void
    {
        config()->set('operations.monitoring.slow_request_threshold_ms', 50);

        // Fast 200 OK route -> must NOT write a bucket row.
        $this->getJson('/api/v1/platform/status')->assertStatus(200);
        $this->assertSame(0, PerformanceMetricBucket::query()->count());

        $service = app(PerformanceMonitoringService::class);
        $service->recordApiMetric('GET', 'api/v1/wallet', 200, 25); // fast success -> skipped
        $this->assertSame(0, PerformanceMetricBucket::query()->count());

        // Slow 200, 404, 429, and 500 -> aggregated into hourly buckets.
        $service->recordApiMetric('GET', 'api/v1/wallet', 200, 120);
        $service->recordApiMetric('GET', 'api/v1/wallet', 404, 15);
        $service->recordApiMetric('POST', 'api/v1/vtu/orders', 429, 10);
        $service->recordApiMetric('POST', 'api/v1/vtu/orders', 500, 200);

        $walletBucket = PerformanceMetricBucket::query()
            ->where('metric_type', PerformanceMetricBucket::TYPE_API_ROUTE)
            ->where('metric_key', 'GET api/v1/wallet')
            ->firstOrFail();

        $this->assertSame(2, $walletBucket->total_count);
        $this->assertSame(1, $walletBucket->slow_count);
        $this->assertSame(1, $walletBucket->error_4xx_count);
        $this->assertSame(0, $walletBucket->error_5xx_count);
        $this->assertSame(120, $walletBucket->max_duration_ms);

        $ordersBucket = PerformanceMetricBucket::query()
            ->where('metric_type', PerformanceMetricBucket::TYPE_API_ROUTE)
            ->where('metric_key', 'POST api/v1/vtu/orders')
            ->firstOrFail();

        $this->assertSame(2, $ordersBucket->total_count);
        $this->assertSame(1, $ordersBucket->slow_count);
        $this->assertSame(1, $ordersBucket->error_4xx_count);
        $this->assertSame(1, $ordersBucket->rate_limited_429_count);
        $this->assertSame(1, $ordersBucket->error_5xx_count);
        $this->assertSame(200, $ordersBucket->max_duration_ms);
    }

    public function test_api_middleware_detects_slow_requests_without_recording_query_or_body(): void
    {
        config()->set('operations.monitoring.slow_request_threshold_ms', 50);

        Route::middleware('api')->get('/api/v1/_test/slow-probe', function () {
            usleep(65_000); // ~65ms

            return response()->json(['ok' => true], 200);
        });

        $this->getJson('/api/v1/_test/slow-probe?secret=should_not_appear')
            ->assertStatus(200);

        $bucket = PerformanceMetricBucket::query()
            ->where('metric_type', PerformanceMetricBucket::TYPE_API_ROUTE)
            ->where('metric_key', 'GET api/v1/_test/slow-probe')
            ->first();

        $this->assertNotNull($bucket);
        $this->assertSame(1, $bucket->slow_count);
        $this->assertStringNotContainsString('should_not_appear', $bucket->metric_key);
    }

    public function test_queue_stats_and_operational_snapshot_exclude_sensitive_payloads(): void
    {
        DB::table('jobs')->insert([
            'queue' => 'default',
            'payload' => json_encode(['secret_token' => 'sk_live_never_expose', 'customer_email' => 'pii@example.com']),
            'attempts' => 0,
            'reserved_at' => null,
            'available_at' => now()->timestamp,
            'created_at' => now()->timestamp,
        ]);

        DB::table('failed_jobs')->insert([
            'uuid' => (string) Str::uuid(),
            'connection' => 'database',
            'queue' => 'default',
            'payload' => json_encode(['password' => 'never_expose_password']),
            'exception' => 'RuntimeException: secret_key=sk_live_123',
            'failed_at' => now()->subMinutes(5),
        ]);

        $superAdmin = $this->createUserWithRole('super_admin');
        Sanctum::actingAs($superAdmin);

        $response = $this->getJson('/api/v1/admin/monitoring/performance')
            ->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => [
                    'queue' => [
                        'pending_jobs' => 1,
                        'failed_jobs' => 1,
                    ],
                ],
            ]);

        $rawJson = $response->getContent();
        $this->assertIsString($rawJson);
        $this->assertStringNotContainsString('sk_live_never_expose', $rawJson);
        $this->assertStringNotContainsString('never_expose_password', $rawJson);
        $this->assertStringNotContainsString('pii@example.com', $rawJson);
        $this->assertArrayHasKey('operations', $response->json('data'));
        $this->assertArrayHasKey('pending_transactions', $response->json('data.operations'));
        $this->assertCount(1, $response->json('data.queue.latest_failed_at'));
    }

    public function test_paystack_and_datasnap_telemetry_and_retention_cleanup(): void
    {
        Http::fake([
            'https://api.paystack.co/*' => Http::response(['status' => true, 'data' => ['status' => 'success']], 200),
            'https://datasnap.ng/*' => Http::response(['status' => 'failed'], 503),
        ]);

        $paystack = new PaystackService([
            'base_url' => 'https://api.paystack.co',
            'secret_key' => 'sk_test_never_logged',
            'timeout' => 10,
        ]);
        $paystack->verifyTransaction('ref_perf_1');

        $datasnap = new DataSnapProvider([
            'base_url' => 'https://datasnap.ng',
            'api_key' => 'ds_key_never_logged',
            'timeout' => 10,
        ]);
        try {
            $datasnap->purchaseAirtime('MTN', '08012345678', 10000, 'REF_PERF_DS_1');
        } catch (\Throwable) {
            // Expected 503 provider exception; telemetry should still record failure.
        }

        $paystackBucket = PerformanceMetricBucket::query()
            ->where('metric_type', PerformanceMetricBucket::TYPE_EXTERNAL_SERVICE)
            ->where('metric_key', 'paystack')
            ->first();

        $datasnapBucket = PerformanceMetricBucket::query()
            ->where('metric_type', PerformanceMetricBucket::TYPE_EXTERNAL_SERVICE)
            ->where('metric_key', 'datasnap')
            ->first();

        $this->assertNotNull($paystackBucket);
        $this->assertSame(1, $paystackBucket->total_count);
        $this->assertSame(0, $paystackBucket->failure_count);

        $this->assertNotNull($datasnapBucket);
        $this->assertSame(1, $datasnapBucket->total_count);
        $this->assertSame(1, $datasnapBucket->failure_count);

        // Old bucket beyond retention is pruned by MaintenanceService.
        PerformanceMetricBucket::create([
            'bucket_hour' => now()->subDays(30)->startOfHour(),
            'metric_type' => PerformanceMetricBucket::TYPE_API_ROUTE,
            'metric_key' => 'GET api/v1/old',
            'total_count' => 1,
            'slow_count' => 1,
        ]);

        $maintenance = app(MaintenanceService::class)->runAll();
        $this->assertSame(1, $maintenance['performance_metric_buckets_pruned']);
    }

    public function test_monitoring_failure_never_interrupts_normal_api_or_provider_operations(): void
    {
        Schema::dropIfExists('performance_metric_buckets');

        $this->getJson('/api/v1/platform/status')
            ->assertStatus(200);

        Http::fake([
            'https://api.paystack.co/*' => Http::response([
                'status' => true,
                'data' => ['reference' => 'ref_resilient', 'status' => 'success'],
            ], 200),
        ]);

        $paystack = new PaystackService([
            'base_url' => 'https://api.paystack.co',
            'secret_key' => 'sk_test_resilient',
            'timeout' => 10,
        ]);
        $result = $paystack->verifyTransaction('ref_resilient');
        $this->assertTrue((bool) ($result['status'] ?? false));
    }

    public function test_performance_endpoint_enforces_super_admin_only_access(): void
    {
        $this->getJson('/api/v1/admin/monitoring/performance')->assertStatus(401);

        $admin = $this->createUserWithRole('admin');
        Sanctum::actingAs($admin);
        $this->getJson('/api/v1/admin/monitoring/performance')->assertStatus(403);

        $superAdmin = $this->createUserWithRole('super_admin');
        Sanctum::actingAs($superAdmin);
        $this->getJson('/api/v1/admin/monitoring/performance')->assertStatus(200);
    }
}
