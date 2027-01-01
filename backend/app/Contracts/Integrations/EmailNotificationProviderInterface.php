<?php

namespace App\Contracts\Integrations;

interface EmailNotificationProviderInterface
{
    public const OUTCOME_SENT = 'sent';
    public const OUTCOME_RETRYABLE = 'retryable';
    public const OUTCOME_FAILED = 'failed';

    public function providerName(): string;

    /**
     * Send a transactional email notification.
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    public function send(
        string $recipientEmail,
        string $subject,
        string $textBody,
        ?string $htmlBody = null,
        array $options = [],
    ): array;
}
