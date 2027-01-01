<?php

namespace App\Services\Education;

use App\Contracts\Integrations\EducationPinProviderInterface;

class EducationPinProviderResponseNormalizer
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
     * Strip both provider credentials AND raw PIN values from unencrypted metadata JSON.
     *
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
        'pin',
        'serial',
    ];

    /**
     * Normalize an Education PIN purchase or status response.
     *
     * Unknown statuses OR "success" responses that fail to deliver the full requested quantity
     * of non-empty PINs ALWAYS downgrade to OUTCOME_PENDING for safe reconciliation.
     *
     * @param  array<string, mixed>  $raw
     * @return array{
     *     outcome: string,
     *     provider_reference: ?string,
     *     pins: list<array{pin: string, serial_number: ?string}>,
     *     message: string,
     *     provider_status: string
     * }
     */
    public function normalizePurchaseResponse(array $raw, int $expectedQuantity): array
    {
        $expectedQuantity = max(1, $expectedQuantity);
        $rawStatus = strtolower(trim((string) ($raw['outcome'] ?? $raw['status'] ?? '')));

        $outcome = match (true) {
            in_array($rawStatus, self::SUCCESS_STATUSES, true) => EducationPinProviderInterface::OUTCOME_SUCCESS,
            in_array($rawStatus, self::FAILED_STATUSES, true) => EducationPinProviderInterface::OUTCOME_FAILED,
            in_array($rawStatus, self::PENDING_STATUSES, true) => EducationPinProviderInterface::OUTCOME_PENDING,
            default => EducationPinProviderInterface::OUTCOME_PENDING,
        };

        $providerRef = isset($raw['provider_reference']) && is_string($raw['provider_reference'])
            ? $this->cleanShortText($raw['provider_reference'], 128)
            : (isset($raw['reference']) && is_string($raw['reference']) ? $this->cleanShortText($raw['reference'], 128) : null);

        $pins = $this->extractPins($raw);

        // Enforce PIN delivery integrity: never mark Successful without full requested PIN count.
        if ($outcome === EducationPinProviderInterface::OUTCOME_SUCCESS && count($pins) < $expectedQuantity) {
            $outcome = EducationPinProviderInterface::OUTCOME_PENDING;
            $rawStatus = 'success_incomplete_pins';
            $pins = [];
            $message = 'Provider reported completion with incomplete PIN delivery; flagged for reconciliation.';
        } else {
            // Never retain PIN values on non-successful responses.
            if ($outcome !== EducationPinProviderInterface::OUTCOME_SUCCESS) {
                $pins = [];
            }

            $message = match ($outcome) {
                EducationPinProviderInterface::OUTCOME_SUCCESS => 'Education PIN generated successfully.',
                EducationPinProviderInterface::OUTCOME_FAILED => 'Education PIN provider rejected the purchase.',
                default => 'Education PIN purchase is pending provider confirmation.',
            };
        }

        return [
            'outcome' => $outcome,
            'provider_reference' => $providerRef,
            'pins' => $pins,
            'message' => $message,
            'provider_status' => $rawStatus !== '' ? $rawStatus : 'unknown',
        ];
    }

    /**
     * Recursively strip sensitive credential keys AND PIN/serial keys before storing metadata JSON.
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

    /**
     * @param  array<string, mixed>  $raw
     * @return list<array{pin: string, serial_number: ?string}>
     */
    private function extractPins(array $raw): array
    {
        $extracted = [];

        if (is_array($raw['pins'] ?? null)) {
            foreach ($raw['pins'] as $item) {
                if (is_string($item) && trim($item) !== '') {
                    $extracted[] = [
                        'pin' => $this->cleanShortText($item, 128) ?? '',
                        'serial_number' => null,
                    ];
                    continue;
                }

                if (is_array($item)) {
                    $pinValue = $item['pin'] ?? $item['code'] ?? $item['epin'] ?? null;
                    if (is_string($pinValue) && trim($pinValue) !== '') {
                        $serialValue = $item['serial_number'] ?? $item['serial'] ?? null;
                        $extracted[] = [
                            'pin' => $this->cleanShortText($pinValue, 128) ?? '',
                            'serial_number' => is_string($serialValue) ? $this->cleanShortText($serialValue, 128) : null,
                        ];
                    }
                }
            }
        } elseif (is_string($raw['pin'] ?? null) && trim($raw['pin']) !== '') {
            $serialValue = $raw['serial_number'] ?? $raw['serial'] ?? null;
            $extracted[] = [
                'pin' => $this->cleanShortText($raw['pin'], 128) ?? '',
                'serial_number' => is_string($serialValue) ? $this->cleanShortText($serialValue, 128) : null,
            ];
        }

        return array_values(array_filter($extracted, fn (array $row): bool => $row['pin'] !== ''));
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
