<?php

namespace App\Services\Vtu;

use App\Contracts\Integrations\VtuProviderInterface;

class VtuProviderResponseNormalizer
{
    /**
     * @var list<string>
     */
    private const SUCCESS_STATUSES = [
        'success',
        'successful',
        'delivered',
        'completed',
        'ok',
    ];

    /**
     * @var list<string>
     */
    private const FAILED_STATUSES = [
        'failed',
        'fail',
        'rejected',
        'declined',
        'invalid',
        'cancelled',
        'canceled',
        'error',
    ];

    /**
     * @var list<string>
     */
    private const PENDING_STATUSES = [
        'pending',
        'processing',
        'queued',
        'initiated',
        'in_progress',
        'uncertain',
    ];

    /**
     * @var list<string>
     */
    private const SENSITIVE_KEY_FRAGMENTS = [
        'secret',
        'api_key',
        'apikey',
        'token',
        'authorization',
        'password',
        'private',
        'signature',
        'bearer',
    ];

    /**
     * Normalize any VTU provider response array into consistent internal fields.
     *
     * Unknown or ambiguous statuses ALWAYS normalize to OUTCOME_PENDING so automatic
     * refunds are never triggered when delivery is uncertain.
     *
     * @param  array<string, mixed>  $raw
     * @return array{
     *     outcome: string,
     *     provider_reference: ?string,
     *     message: string,
     *     provider_status: string
     * }
     */
    public function normalize(array $raw): array
    {
        $rawStatus = strtolower(trim((string) ($raw['outcome'] ?? $raw['status'] ?? '')));

        $outcome = match (true) {
            in_array($rawStatus, self::SUCCESS_STATUSES, true) => VtuProviderInterface::OUTCOME_SUCCESS,
            in_array($rawStatus, self::FAILED_STATUSES, true) => VtuProviderInterface::OUTCOME_FAILED,
            in_array($rawStatus, self::PENDING_STATUSES, true) => VtuProviderInterface::OUTCOME_PENDING,
            default => VtuProviderInterface::OUTCOME_PENDING,
        };

        $providerRef = isset($raw['provider_reference']) && is_string($raw['provider_reference'])
            ? trim($raw['provider_reference'])
            : (isset($raw['reference']) && is_string($raw['reference']) ? trim($raw['reference']) : null);

        if ($providerRef === '') {
            $providerRef = null;
        }

        $message = isset($raw['message']) && is_string($raw['message']) && trim($raw['message']) !== ''
            ? $this->sanitizeMessage($raw['message'])
            : match ($outcome) {
                VtuProviderInterface::OUTCOME_SUCCESS => 'VTU delivery confirmed by provider.',
                VtuProviderInterface::OUTCOME_FAILED => 'VTU delivery failed at provider.',
                default => 'VTU delivery is pending provider confirmation.',
            };

        return [
            'outcome' => $outcome,
            'provider_reference' => $providerRef,
            'message' => $message,
            'provider_status' => $rawStatus !== '' ? $rawStatus : 'unknown',
        ];
    }

    /**
     * Recursively strip any sensitive keys from metadata arrays before persistence or display.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    public function sanitizeMetadata(array $data): array
    {
        $sanitized = [];

        foreach ($data as $key => $value) {
            $keyLower = strtolower((string) $key);
            if ($this->isSensitiveKey($keyLower)) {
                continue;
            }

            if (is_array($value)) {
                $sanitized[$key] = $this->sanitizeMetadata($value);
            } elseif (is_scalar($value) || $value === null) {
                $sanitized[$key] = is_string($value) ? mb_substr($value, 0, 255) : $value;
            }
        }

        return $sanitized;
    }

    private function isSensitiveKey(string $keyLower): bool
    {
        foreach (self::SENSITIVE_KEY_FRAGMENTS as $fragment) {
            if (str_contains($keyLower, $fragment)) {
                return true;
            }
        }

        return false;
    }

    private function sanitizeMessage(string $message): string
    {
        $clean = trim(preg_replace('/\s+/', ' ', $message) ?? '');

        return mb_substr($clean, 0, 200);
    }
}
