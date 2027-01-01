<?php

namespace App\Services\Notifications\Email;

use App\Contracts\Integrations\EmailNotificationProviderInterface;
use App\Exceptions\NotificationProviderException;

/**
 * Fail-closed default Email notification provider used until a transactional mail provider is configured.
 */
class NullEmailNotificationProvider implements EmailNotificationProviderInterface
{
    public function providerName(): string
    {
        return 'null';
    }

    public function send(
        string $recipientEmail,
        string $subject,
        string $textBody,
        ?string $htmlBody = null,
        array $options = [],
    ): array {
        throw new NotificationProviderException(
            'No email notification provider driver is currently configured.',
            isRetryable: false,
            errorCode: 'email_provider_not_configured',
            httpStatus: 503,
        );
    }
}
