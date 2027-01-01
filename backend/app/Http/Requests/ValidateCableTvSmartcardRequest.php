<?php

namespace App\Http\Requests;

use App\Models\CableTvProvider;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class ValidateCableTvSmartcardRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user() !== null;
    }

    protected function prepareForValidation(): void
    {
        if (is_string($this->input('provider_code'))) {
            $this->merge([
                'provider_code' => strtoupper(trim($this->input('provider_code'))),
            ]);
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'provider_code' => ['required', 'string', Rule::in(CableTvProvider::SUPPORTED_CODES)],
            'smartcard_number' => [
                'required',
                function (string $attribute, mixed $value, Closure $fail): void {
                    if (self::normalizeSmartcardNumber($value) === null) {
                        $fail('Enter a valid smartcard / IUC number (8 to 16 digits).');
                    }
                },
            ],
        ];
    }

    public function normalizedSmartcardNumber(): string
    {
        $number = self::normalizeSmartcardNumber($this->validated('smartcard_number'));
        if ($number === null) {
            throw new \InvalidArgumentException('Validated smartcard number could not be normalized.');
        }

        return $number;
    }

    public static function normalizeSmartcardNumber(mixed $raw): ?string
    {
        if (! is_string($raw) && ! is_int($raw)) {
            return null;
        }

        $clean = preg_replace('/[\s-]+/', '', trim((string) $raw));
        if (! is_string($clean) || preg_match('/^\d{8,16}$/', $clean) !== 1) {
            return null;
        }

        return $clean;
    }
}
