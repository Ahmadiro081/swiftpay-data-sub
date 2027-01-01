<?php

namespace App\Contracts\Integrations;

interface SmsProviderInterface
{
    public const OUTCOME_SENT = 'sent';
    public const OUTCOME_RETRYABLE = 'retryable';
    public const OUTCOME_FAILED = 'failed';

    public const CATEGORY_OTP = 'otp';
    public const CATEGORY_TRANSACTIONAL = 'transactional';

    public function providerName(): string;

    /**
     * Send a transactional SMS notification.
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    public function send(string $recipientPhone, string $message, array $options = []): array;

    /**
     * Send a high-priority OTP SMS (supports dedicated DND/OTP routes where vendors differentiate).
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    public function sendOtp(string $recipientPhone, string $message, array $options = []): array;
}
