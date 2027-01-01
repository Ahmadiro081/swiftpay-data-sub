<?php

namespace App\Services\Notifications\Email;

use App\Contracts\Integrations\EmailNotificationProviderInterface;
use App\Exceptions\NotificationProviderException;
use Closure;

/**
 * Deterministic offline mock Email notification provider for isolated automated tests.
 * Never performs live network calls.
 */
class MockEmailNotificationProvider implements EmailNotificationProviderInterface
{
    /**
     * @var list<array<string, mixed>>
     */
    public array $recordedEmails = [];

    private string $defaultOutcome = self::OUTCOME_SENT;
    private ?Closure $sendHandler = null;

    public function providerName(): string
    {
        return 'mock';
    }

    public function setDefaultOutcome(string $outcome): self
    {
        $this->defaultOutcome = $outcome;

        return $this;
    }

    public function usingSendHandler(?Closure $handler): self
    {
        $this->sendHandler = $handler;

        return $this;
    }

    public function reset(): self
    {
        $this->recordedEmails = [];
        $this->defaultOutcome = self::OUTCOME_SENT;
        $this->sendHandler = null;

        return $this;
    }

    public function send(
        string $recipientEmail,
        string $subject,
        string $textBody,
        ?string $htmlBody = null,
        array $options = [],
    ): array {
        $record = [
            'recipient' => $recipientEmail,
            'subject' => $subject,
            'text_body' => $textBody,
            'html_body' => $htmlBody,
            'options' => $options,
        ];
        $this->recordedEmails[] = $record;

        if ($this->sendHandler !== null) {
            return ($this->sendHandler)($record);
        }

        if ($this->defaultOutcome === 'timeout') {
            throw new NotificationProviderException(
                'Mock Email provider timed out.',
                isRetryable: true,
                errorCode: 'email_timeout',
                httpStatus: 504,
            );
        }

        if ($this->defaultOutcome === 'permanent_error') {
            throw new NotificationProviderException(
                'Mock Email provider rejected recipient address.',
                isRetryable: false,
                errorCode: 'email_invalid_recipient',
                httpStatus: 400,
            );
        }

        $ref = (string) ($options['reference'] ?? ('email-' . count($this->recordedEmails)));

        return [
            'status' => $this->defaultOutcome,
            'provider_message_id' => 'MOCK-MAIL-' . substr(md5($ref . '-' . count($this->recordedEmails)), 0, 10),
            'message' => match ($this->defaultOutcome) {
                self::OUTCOME_SENT => 'Email accepted by mock provider.',
                self::OUTCOME_RETRYABLE => 'Mock Email provider temporarily unavailable.',
                default => 'Mock Email provider rejected email.',
            },
        ];
    }
}
