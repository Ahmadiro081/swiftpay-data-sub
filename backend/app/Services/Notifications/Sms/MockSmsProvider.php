<?php

namespace App\Services\Notifications\Sms;

use App\Contracts\Integrations\SmsProviderInterface;
use App\Exceptions\NotificationProviderException;
use Closure;

/**
 * Deterministic offline mock SMS provider for isolated automated tests.
 * Never performs live network calls.
 */
class MockSmsProvider implements SmsProviderInterface
{
    /**
     * @var list<array<string, mixed>>
     */
    public array $recordedMessages = [];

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
        $this->recordedMessages = [];
        $this->defaultOutcome = self::OUTCOME_SENT;
        $this->sendHandler = null;

        return $this;
    }

    public function send(string $recipientPhone, string $message, array $options = []): array
    {
        return $this->dispatch(self::CATEGORY_TRANSACTIONAL, $recipientPhone, $message, $options);
    }

    public function sendOtp(string $recipientPhone, string $message, array $options = []): array
    {
        return $this->dispatch(self::CATEGORY_OTP, $recipientPhone, $message, $options);
    }

    /**
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    private function dispatch(string $category, string $recipientPhone, string $message, array $options): array
    {
        $record = [
            'category' => $category,
            'recipient' => $recipientPhone,
            'message' => $message,
            'options' => $options,
        ];
        $this->recordedMessages[] = $record;

        if ($this->sendHandler !== null) {
            return ($this->sendHandler)($record);
        }

        if ($this->defaultOutcome === 'timeout') {
            throw new NotificationProviderException(
                'Mock SMS provider timed out.',
                isRetryable: true,
                errorCode: 'sms_timeout',
                httpStatus: 504,
            );
        }

        if ($this->defaultOutcome === 'permanent_error') {
            throw new NotificationProviderException(
                'Mock SMS provider rejected recipient number.',
                isRetryable: false,
                errorCode: 'sms_invalid_recipient',
                httpStatus: 400,
            );
        }

        $ref = (string) ($options['reference'] ?? ('sms-' . count($this->recordedMessages)));

        return [
            'status' => $this->defaultOutcome,
            'provider_message_id' => 'MOCK-SMS-' . substr(md5($ref . '-' . count($this->recordedMessages)), 0, 10),
            'message' => match ($this->defaultOutcome) {
                self::OUTCOME_SENT => 'SMS accepted by mock provider.',
                self::OUTCOME_RETRYABLE => 'Mock SMS provider temporarily unavailable.',
                default => 'Mock SMS provider rejected message.',
            },
        ];
    }
}
