<?php

namespace App\Services\Notifications\Sms;

use App\Contracts\Integrations\SmsProviderInterface;
use App\Exceptions\NotificationProviderException;

/**
 * Fail-closed default SMS provider used until an upstream SMS aggregator is selected.
 */
class NullSmsProvider implements SmsProviderInterface
{
    public function providerName(): string
    {
        return 'null';
    }

    public function send(string $recipientPhone, string $message, array $options = []): array
    {
        throw new NotificationProviderException(
            'No SMS provider driver is currently configured.',
            isRetryable: false,
            errorCode: 'sms_provider_not_configured',
            httpStatus: 503,
        );
    }

    public function sendOtp(string $recipientPhone, string $message, array $options = []): array
    {
        throw new NotificationProviderException(
            'No SMS provider driver is currently configured.',
            isRetryable: false,
            errorCode: 'sms_provider_not_configured',
            httpStatus: 503,
        );
    }
}
