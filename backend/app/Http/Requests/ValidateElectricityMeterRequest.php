<?php

namespace App\Http\Requests;

use App\Models\ElectricityProvider;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class ValidateElectricityMeterRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user() !== null;
    }

    protected function prepareForValidation(): void
    {
        if (is_string($this->input('disco_code'))) {
            $this->merge([
                'disco_code' => strtoupper(trim($this->input('disco_code'))),
            ]);
        }

        if (is_string($this->input('meter_type'))) {
            $this->merge([
                'meter_type' => strtolower(trim($this->input('meter_type'))),
            ]);
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'disco_code' => ['required', 'string', 'max:32', 'regex:/^[A-Z0-9_-]+$/'],
            'meter_type' => ['required', 'string', Rule::in(ElectricityProvider::METER_TYPES)],
            'meter_number' => [
                'required',
                function (string $attribute, mixed $value, Closure $fail): void {
                    if (self::normalizeMeterNumber($value) === null) {
                        $fail('Enter a valid meter/account number (8 to 16 digits).');
                    }
                },
            ],
        ];
    }

    public function normalizedMeterNumber(): string
    {
        $meter = self::normalizeMeterNumber($this->validated('meter_number'));
        if ($meter === null) {
            throw new \InvalidArgumentException('Validated meter number could not be normalized.');
        }

        return $meter;
    }

    public static function normalizeMeterNumber(mixed $raw): ?string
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
