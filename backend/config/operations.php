<?php

return [

    'locks' => [
        'store' => env('OPS_LOCK_STORE'),
        'default_ttl_seconds' => (int) env('OPS_LOCK_TTL_SECONDS', 300),
    ],

    'notifications' => [
        'enabled' => filter_var(env('OPS_NOTIFICATIONS_ENABLED', true), FILTER_VALIDATE_BOOLEAN),
        'batch_size' => (int) env('OPS_NOTIFICATIONS_BATCH_SIZE', 50),
        'schedule_every_minutes' => (int) env('OPS_NOTIFICATIONS_EVERY_MINUTES', 1),
        'lock_ttl_seconds' => (int) env('OPS_NOTIFICATIONS_LOCK_TTL_SECONDS', 120),
    ],

    'reconciliation' => [
        'enabled' => filter_var(env('OPS_RECONCILIATION_ENABLED', true), FILTER_VALIDATE_BOOLEAN),
        'batch_size' => (int) env('OPS_RECONCILIATION_BATCH_SIZE', 25),
        'min_age_seconds' => (int) env('OPS_RECONCILIATION_MIN_AGE_SECONDS', 30),
        'paystack_min_age_seconds' => (int) env('OPS_PAYSTACK_RECONCILIATION_MIN_AGE_SECONDS', 120),
        'paystack_max_age_hours' => (int) env('OPS_PAYSTACK_RECONCILIATION_MAX_AGE_HOURS', 72),
        'paystack_backoff_seconds' => [600, 1800, 7200, 21600, 43200],
        'schedule_every_minutes' => (int) env('OPS_RECONCILIATION_EVERY_MINUTES', 5),
        'lock_ttl_seconds' => (int) env('OPS_RECONCILIATION_LOCK_TTL_SECONDS', 300),
    ],

    'maintenance' => [
        'enabled' => filter_var(env('OPS_MAINTENANCE_ENABLED', true), FILTER_VALIDATE_BOOLEAN),
        'batch_size' => (int) env('OPS_MAINTENANCE_BATCH_SIZE', 500),
        'otp_expired_retention_hours' => (int) env('OPS_OTP_EXPIRED_RETENTION_HOURS', 24),
        'notification_sent_retention_days' => (int) env('OPS_NOTIFICATION_SENT_RETENTION_DAYS', 30),
        'notification_failed_retention_days' => (int) env('OPS_NOTIFICATION_FAILED_RETENTION_DAYS', 90),
        'stale_idempotency_reservation_minutes' => (int) env('OPS_STALE_IDEMPOTENCY_MINUTES', 60),
        'schedule_daily_at' => (string) env('OPS_MAINTENANCE_DAILY_AT', '02:30'),
        'lock_ttl_seconds' => (int) env('OPS_MAINTENANCE_LOCK_TTL_SECONDS', 300),
    ],

    'monitoring' => [
        'enabled' => filter_var(env('OPS_MONITORING_ENABLED', true), FILTER_VALIDATE_BOOLEAN),
        'slow_request_threshold_ms' => (int) env('OPS_SLOW_REQUEST_THRESHOLD_MS', 500),
        'metric_retention_days' => (int) env('OPS_METRIC_RETENTION_DAYS', 14),
    ],

];
