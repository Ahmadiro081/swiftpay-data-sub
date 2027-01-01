<?php

namespace App\Services\CableTv;

use App\Contracts\Integrations\CableTvProviderInterface;

class CableTvProviderResponseNormalizer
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
        'bearer',
        'password',
        'private',
        'signature',
    ];

    /**
     * Normalize smartcard/IUC validation responses from any Cable TV provider adapter.
     *
     * @param  array<string, mixed>  $raw
     * @return array{
     *     valid: bool,
     *     customer_name: ?string,
     *     customer_status: ?string,
     *     current_bouquet: ?string,
     *     due_date: ?string,
     *     message: string
     * }
     */
    public function normalizeSmartcardVerification(array $raw): array
    {
        $valid = (bool) ($raw['valid'] ?? false);

        $customerName = isset($raw['customer_name']) && is_string($raw['customer_name'])
            ? $this->cleanShortText($raw['customer_name'], 191)
            : null;
        $customerStatus = isset($raw['customer_status']) && is_string($raw['customer_status'])
            ? $this->cleanShortText($raw['customer_status'], 64)
            : null;
        $currentBouquet = isset($raw['current_bouquet']) && is_string($raw['current_bouquet'])
            ? $this->cleanShortText($raw['current_bouquet'], 150)
            : null;
        $dueDate = isset($raw['due_date']) && is_string($raw['due_date'])
            ? $this->cleanShortText($raw['due_date'], 64)
            : null;

        // Require a verified non-empty subscriber name before trusting valid=true.
        if ($valid && ($customerName === null || $customerName === '')) {
            $valid = false;
        }

        $message = isset($raw['message']) && is_string($raw['message']) && trim($raw['message']) !== ''
            ? $this->cleanShortText($raw['message'], 200)
            : ($valid ? 'Smartcard / IUC verified successfully.' : 'Unable to verify smartcard / IUC number.');

        return [
            'valid' => $valid,
            'customer_name' => $customerName,
            'customer_status' => $customerStatus,
            'current_bouquet' => $currentBouquet,
            'due_date' => $dueDate,
            'message' => $message,
        ];
    }

    /**
     * Normalize subscription vending or status query responses.
     *
     * Unknown or ambiguous statuses ALWAYS normalize to OUTCOME_PENDING so automatic
     * refunds are never triggered when subscription activation is uncertain.
     *
     * @param  array<string, mixed>  $raw
     * @return array{
     *     outcome: string,
     *     provider_reference: ?string,
     *     message: string,
     *     provider_status: string
     * }
     */
    public function normalizeVendResponse(array $raw): array
    {
        $rawStatus = strtolower(trim((string) ($raw['outcome'] ?? $raw['status'] ?? '')));

        $outcome = match (true) {
            in_array($rawStatus, self::SUCCESS_STATUSES, true) => CableTvProviderInterface::OUTCOME_SUCCESS,
            in_array($rawStatus, self::FAILED_STATUSES, true) => CableTvProviderInterface::OUTCOME_FAILED,
            in_array($rawStatus, self::PENDING_STATUSES, true) => CableTvProviderInterface::OUTCOME_PENDING,
            default => CableTvProviderInterface::OUTCOME_PENDING,
        };

        $providerRef = isset($raw['provider_reference']) && is_string($raw['provider_reference'])
            ? $this->cleanShortText($raw['provider_reference'], 128)
            : (isset($raw['reference']) && is_string($raw['reference']) ? $this->cleanShortText($raw['reference'], 128) : null);

        $message = isset($raw['message']) && is_string($raw['message']) && trim($raw['message']) !== ''
            ? $this->cleanShortText($raw['message'], 200)
            : match ($outcome) {
                CableTvProviderInterface::OUTCOME_SUCCESS => 'Cable TV subscription activated successfully.',
                CableTvProviderInterface::OUTCOME_FAILED => 'Cable TV provider rejected the subscription.',
                default => 'Cable TV subscription is pending provider confirmation.',
            };

        return [
            'outcome' => $outcome,
            'provider_reference' => $providerRef,
            'message' => $message,
            'provider_status' => $rawStatus !== '' ? $rawStatus : 'unknown',
        ];
    }

    /**
     * Recursively strip sensitive credential keys before persisting metadata.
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

    private function cleanShortText(string $value, int $maxLength): ?string
    {
        $clean = trim(preg_replace('/\s+/', ' ', $value) ?? '');
        if ($clean === '') {
            return null;
        }

        return mb_substr($clean, 0, $maxLength);
    }
}
