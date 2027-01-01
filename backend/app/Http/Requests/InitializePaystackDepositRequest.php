<?php

namespace App\Http\Requests;

use Closure;
use Illuminate\Foundation\Http\FormRequest;

class InitializePaystackDepositRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user() !== null;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        $minNgn = max(1, (int) config('services.paystack.min_deposit_ngn', 200));
        $maxNgn = max($minNgn, (int) config('services.paystack.max_deposit_ngn', 2000000));
        $minKobo = $minNgn * 100;
        $maxKobo = $maxNgn * 100;

        return [
            'amount' => [
                'required',
                function (string $attribute, mixed $value, Closure $fail) use ($minNgn, $maxNgn, $minKobo, $maxKobo): void {
                    $kobo = self::parseNgnToKobo($value);

                    if ($kobo === null) {
                        $fail('The amount must be a valid NGN figure with at most 2 decimal places.');
                        return;
                    }

                    if ($kobo < $minKobo) {
                        $fail(sprintf('Minimum wallet funding is ₦%s.', number_format($minNgn)));
                        return;
                    }

                    if ($kobo > $maxKobo) {
                        $fail(sprintf('Maximum single funding amount is ₦%s.', number_format($maxNgn)));
                    }
                },
            ],
        ];
    }

    public function amountKobo(): int
    {
        $kobo = self::parseNgnToKobo($this->validated('amount'));

        if ($kobo === null || $kobo <= 0) {
            throw new \InvalidArgumentException('Validated deposit amount could not be converted to kobo.');
        }

        return $kobo;
    }

    /**
     * Strictly convert a positive NGN value (int, float, or decimal string with <= 2 decimals)
     * into exact integer kobo without IEEE-754 floating-point rounding bugs.
     */
    public static function parseNgnToKobo(mixed $value): ?int
    {
        if (is_bool($value) || is_array($value) || is_object($value) || $value === null) {
            return null;
        }

        if (is_int($value)) {
            return $value > 0 ? $value * 100 : null;
        }

        if (is_float($value)) {
            if (! is_finite($value) || $value <= 0) {
                return null;
            }
            $normalized = rtrim(rtrim(sprintf('%.6F', $value), '0'), '.');
        } elseif (is_string($value)) {
            $normalized = trim($value);
        } else {
            return null;
        }

        if (preg_match('/^\d+(?:\.\d{1,2})?$/', $normalized) !== 1) {
            return null;
        }

        $koboStr = bcmul($normalized, '100', 0);
        if (bccomp($koboStr, '0', 0) <= 0) {
            return null;
        }

        return (int) $koboStr;
    }
}
