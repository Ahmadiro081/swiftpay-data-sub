<?php

return [

    'otp' => [
        'length' => (int) env('OTP_CODE_LENGTH', 6),
        'ttl_seconds' => (int) env('OTP_TTL_SECONDS', 600),
        'max_attempts' => (int) env('OTP_MAX_ATTEMPTS', 5),
        'resend_cooldown_seconds' => (int) env('OTP_RESEND_COOLDOWN_SECONDS', 60),
        'request_rate_limit_per_minute' => (int) env('OTP_REQUEST_RATE_LIMIT_PER_MINUTE', 5),
        'verify_rate_limit_per_minute' => (int) env('OTP_VERIFY_RATE_LIMIT_PER_MINUTE', 10),
    ],

    'outbox' => [
        'max_attempts' => (int) env('NOTIFICATION_OUTBOX_MAX_ATTEMPTS', 3),
        'retry_backoff_seconds' => [30, 120, 300],
    ],

];
