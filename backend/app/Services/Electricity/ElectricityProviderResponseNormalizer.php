<?php

namespace App\Services\Electricity;

use App\Contracts\Integrations\ElectricityProviderInterface;

class ElectricityProviderResponseNormalizer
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
        'access_token',
        'auth_token',
        'bearer',
        'authorization',
        'password',
        'private',
        'signature',
    ];

    /**
     * Normalize meter/customer validation output from any electricity provider adapter.
     *
     * @param  array<string, mixed>  $raw
     * @return array{
     *     valid: bool,
     *     customer_name: ?string,
     *     customer_address: ?string,
     *     tariff_class: ?string,
     *     message: string
     * }
     */
    public function normalizeMeterVerification(array $raw): array
    {
        $valid = (bool) ($raw['valid'] ?? false);

        $customerName = isset($raw['customer_name']) && is_string($raw['customer_name'])
            ? $this->cleanShortText($raw['customer_name'], 191)
            : null;
        $customerAddress = isset($raw['customer_address']) && is_string($raw['customer_address'])
            ? $this->cleanShortText($raw['customer_address'], 255)
            : null;
        $tariffClass = isset($raw['tariff_class']) && is_string($raw['tariff_class'])
            ? $this->cleanShortText($raw['tariff_class'], 80)
            : null;

        // Require a non-empty verified customer name before trusting valid=true.
        if ($valid && ($customerName === null || $customerName === '')) {
            $valid = false;
        }

        $message = isset($raw['message']) && is_string($raw['message']) && trim($raw['message']) !== ''
            ? $this->cleanShortText($raw['message'], 200)
            : ($valid ? 'Meter verified successfully.' : 'Unable to verify meter details.');

        return [
            'valid' => $valid,
            'customer_name' => $customerName,
            'customer_address' => $customerAddress,
            'tariff_class' => $tariffClass,
            'message' => $message,
        ];
    }

    /**
     * Normalize an electricity vend or status query response into consistent internal statuses.
     *
     * Unknown/ambiguous statuses OR prepaid "success" responses missing a token ALWAYS normalize
     * to OUTCOME_PENDING so orders are flagged for reconciliation rather than silently succeeding
     * or auto-refunding prematurely.
     *
     * @param  array<string, mixed>  $raw
     * @return array{
     *     outcome: string,
     *     provider_reference: ?string,
     *     token: ?string,
     *     units: ?string,
     *     message: string,
     *     provider_status: string
     * }
     */
    public function normalizeVendResponse(array $raw, string $meterType): array
    {
        $meterType = strtolower(trim($meterType));
        $rawStatus = strtolower(trim((string) ($raw['outcome'] ?? $raw['status'] ?? '')));

        $outcome = match (true) {
            in_array($rawStatus, self::SUCCESS_STATUSES, true) => ElectricityProviderInterface::OUTCOME_SUCCESS,
            in_array($rawStatus, self::FAILED_STATUSES, true) => ElectricityProviderInterface::OUTCOME_FAILED,
            in_array($rawStatus, self::PENDING_STATUSES, true) => ElectricityProviderInterface::OUTCOME_PENDING,
            default => ElectricityProviderInterface::OUTCOME_PENDING,
        };

        $providerRef = isset($raw['provider_reference']) && is_string($raw['provider_reference'])
            ? $this->cleanShortText($raw['provider_reference'], 128)
            : (isset($raw['reference']) && is_string($raw['reference']) ? $this->cleanShortText($raw['reference'], 128) : null);

        $token = null;
        if ($meterType === ElectricityProviderInterface::METER_TYPE_PREPAID) {
            $rawToken = $raw['token'] ?? $raw['purchased_code'] ?? null;
            if (is_string($rawToken) && trim($rawToken) !== '') {
                $token = $this->cleanShortText($rawToken, 100);
            }
        }

        $units = null;
        if (isset($raw['units']) && (is_string($raw['units']) || is_numeric($raw['units']))) {
            $units = $this->cleanShortText((string) $raw['units'], 40);
        }

        $message = isset($raw['message']) && is_string($raw['message']) && trim($raw['message']) !== ''
            ? $this->cleanShortText($raw['message'], 200)
            : match ($outcome) {
                ElectricityProviderInterface::OUTCOME_SUCCESS => 'Electricity payment completed successfully.',
                ElectricityProviderInterface::OUTCOME_FAILED => 'Electricity provider rejected the payment.',
                default => 'Electricity payment is pending provider confirmation.',
            };

        // Never mark a prepaid purchase Successful without an actual STS token.
        if (
            $meterType === ElectricityProviderInterface::METER_TYPE_PREPAID
            && $outcome === ElectricityProviderInterface::OUTCOME_SUCCESS
            && ($token === null || $token === '')
        ) {
            $outcome = ElectricityProviderInterface::OUTCOME_PENDING;
            $rawStatus = 'success_missing_prepaid_token';
            $message = 'Provider reported completion without a prepaid token; flagged for reconciliation.';
        }

        return [
            'outcome' => $outcome,
            'provider_reference' => $providerRef,
            'token' => $token,
            'units' => $units,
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
