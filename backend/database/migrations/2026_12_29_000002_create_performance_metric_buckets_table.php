<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('performance_metric_buckets', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->timestamp('bucket_hour')->index();
            $table->string('metric_type', 32);
            $table->string('metric_key', 120);
            $table->unsignedBigInteger('total_count')->default(0);
            $table->unsignedBigInteger('slow_count')->default(0);
            $table->unsignedBigInteger('error_4xx_count')->default(0);
            $table->unsignedBigInteger('error_5xx_count')->default(0);
            $table->unsignedBigInteger('rate_limited_429_count')->default(0);
            $table->unsignedBigInteger('failure_count')->default(0);
            $table->unsignedBigInteger('total_duration_ms')->default(0);
            $table->unsignedInteger('max_duration_ms')->default(0);
            $table->timestamps();

            $table->unique(['bucket_hour', 'metric_type', 'metric_key'], 'perf_metric_bucket_unique');
            $table->index(['metric_type', 'bucket_hour'], 'perf_metric_type_hour_idx');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('performance_metric_buckets');
    }
};
