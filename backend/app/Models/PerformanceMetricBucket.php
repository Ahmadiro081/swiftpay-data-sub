<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;

class PerformanceMetricBucket extends Model
{
    use HasUuids;

    public const TYPE_API_ROUTE = 'api_route';
    public const TYPE_EXTERNAL_SERVICE = 'external_service';

    protected $fillable = [
        'bucket_hour',
        'metric_type',
        'metric_key',
        'total_count',
        'slow_count',
        'error_4xx_count',
        'error_5xx_count',
        'rate_limited_429_count',
        'failure_count',
        'total_duration_ms',
        'max_duration_ms',
    ];

    protected function casts(): array
    {
        return [
            'bucket_hour' => 'datetime',
            'total_count' => 'integer',
            'slow_count' => 'integer',
            'error_4xx_count' => 'integer',
            'error_5xx_count' => 'integer',
            'rate_limited_429_count' => 'integer',
            'failure_count' => 'integer',
            'total_duration_ms' => 'integer',
            'max_duration_ms' => 'integer',
        ];
    }
}
