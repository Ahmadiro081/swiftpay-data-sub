<?php

namespace App\Services\Notifications;

use App\Contracts\Integrations\EmailNotificationProviderInterface;
use App\Contracts\Integrations\SmsProviderInterface;

class NotificationResponseNormalizer
{
    /**
     * Sensitive key substrings stripped from persisted notification metadata.
     *
     * @var list<string>
     */
    private const FORBIDDEN_KEY_FRAGMENTS = [
        'secret',
        'api_key',
        'apikey',
        'token',
        'authorization',
        'bearer',
        'password',
        'private',
        'signature',
        'otp',
        'passcode',
        'pin',
        'body',
        'html',
        'text_body',
        'raw_message',
        'sms_text',
    ];

    /**
     * Normalize an SMS or Email provider send response into a consistent internal outcome.
     *
     * @param  array<string, mixed>  $raw
     * @return array{
     *     outcome: string,
     *     provider_message_id: ?string,
     *     provider_status: string,
     *     message: string
     * }
     */
    public function normalizeDeliveryResponse(array $raw): array
    {
        $rawStatus = strtolower(trim((string) ($raw['status'] ?? $raw['state'] ?? '')));
        $providerMessageId = $this->extractNonEmptyString(
            $raw['provider_message_id']
                ?? $raw['message_id']
                ?? $raw['id']
                ?? $raw['reference']
                ?? null
        );

        $outcome = match ($rawStatus) {
            'sent', 'success', 'successful', 'delivered', 'accepted', 'ok', 'queued' => SmsProviderInterface::OUTCOME_SENT,
            'retryable', 'temporary_failure', 'throttled', 'rate_limited', 'timeout', 'deferred', 'pending', 'unavailable' => SmsProviderInterface::OUTCOME_RETRYABLE,
            'failed', 'rejected', 'bounced', 'invalid_recipient', 'error', 'undeliverable', 'blocked' => SmsProviderInterface::OUTCOME_FAILED,
            default => EmailNotificationProviderInterface::OUTCOME_RETRYABLE,
        };

        $safeMessage = $this->sanitizeErrorMessage(
            is_string($raw['message'] ?? null) ? $raw['message'] : null,
            $outcome === SmsProviderInterface::OUTCOME_SENT
                ? 'Notification dispatched successfully.'
                : ($outcome === SmsProviderInterface::OUTCOME_RETRYABLE
                    ? 'Notification delivery temporarily unavailable.'
                    : 'Notification delivery rejected by provider.'),
        );

        return [
            'outcome' => $outcome,
            'provider_message_id' => $providerMessageId,
            'provider_status' => $rawStatus !== '' ? substr($rawStatus, 0, 64) : 'unknown',
            'message' => $safeMessage,
        ];
    }

    /**
     * Strip credentials, OTPs, PINs, and message bodies from metadata before persistence.
     *
     * @param  array<string, mixed>  $metadata
     * @return array<string, mixed>
     */
    public function sanitizeMetadata(array $metadata): array
    {
        $clean = [];

        foreach ($metadata as $key => $value) {
            $keyStr = strtolower((string) $key);

            if ($this->isForbiddenKey($keyStr)) {
                continue;
            }

            if (is_array($value)) {
                $clean[$key] = $this->sanitizeMetadata($value);
            } elseif (is_string($value)) {
                $clean[$key] = $this->sanitizeErrorMessage($value, '');
            } elseif (is_int($value) || is_float($value) || is_bool($value) || $value === null) {
                $clean[$key] = $value;
            }
        }

        return $clean;
    }

    /**
     * Produce a log/DB-safe status or error string with OTP/credential redaction.
     */
    public function sanitizeErrorMessage(?string $message, string $fallback = 'Notification provider error.'): string
    {
        if ($message === null || trim($message) === '') {
            return $fallback;
        }

        $sanitized = trim($message);

        // Redact Bearer tokens, sk_/pk_ keys, and standalone 4-8 digit OTP-like codes.
        $sanitized = preg_replace('/Bearer\s+[A-Za-z0-9\-._~+\/=]+/i', 'Bearer [REDACTED]', $sanitized) ?? $sanitized;
        $sanitized = preg_replace('/\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9_]+\b/i', '[REDACTED_KEY]', $sanitized) ?? $sanitized;
        $sanitized = preg_replace('/\b\d{4,8}\b/', '[REDACTED]', $sanitized) ?? $sanitized;
        $sanitized = preg_replace('/\s+/', ' ', $sanitized) ?? $sanitized;

        return substr(trim($sanitized), 0, 240);
    }

    public function maskPhone(string $phone): string
    {
        $clean = preg_replace('/\s+/', '', trim($phone)) ?? '';
        $len = strlen($clean);
        if ($len <= 4) {
            return str_repeat('*', max(4, $len));
        }
        if ($len <= 7) {
            return substr($clean, 0, 2) . str_repeat('*', $len - 4) . substr($clean, -2);
        }

        return substr($clean, 0, 3) . str_repeat('*', $len - 7) . substr($clean, -4);
    }

    public function maskEmail(string $email): string
    {
        $clean = strtolower(trim($email));
        $parts = explode('@', $clean, 2);
        if (count($parts) !== 2) {
            return '***';
        }

        [$local, $domain] = $parts;
        $visible = strlen($local) <= 2 ? substr($local, 0, 1) : substr($local, 0, 2);

        return $visible . '***@' . $domain;
    }

    private function isForbiddenKey(string $key): bool
    {
        if ($key === 'code' || $key === 'message') {
            return true;
        }

        foreach (self::FORBIDDEN_KEY_FRAGMENTS as $fragment) {
            if (str_contains($key, $fragment)) {
                return true;
            }
        }

        return false;
    }

    private function extractNonEmptyString(mixed $value): ?string
    {
        if (! is_scalar($value)) {
            return null;
        }

        $trimmed = trim((string) $value);

        return $trimmed !== '' ? substr($trimmed, 0, 128) : null;
    }
}
