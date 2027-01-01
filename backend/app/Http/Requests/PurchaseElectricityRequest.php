<?php

namespace App\Http\Requests;

use App\Models\ElectricityProvider;
use App\Support\NigerianPhone;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class PurchaseElectricityRequest extends FormRequest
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
                    if (ValidateElectricityMeterRequest::normalizeMeterNumber($value) === null) {
                        $fail('Enter a valid meter/account number (8 to 16 digits).');
                    }
                },
            ],
            'amount' => [
                'required',
                function (string $attribute, mixed $value, Closure $fail): void {
                    $kobo = InitializePaystackDepositRequest::parseNgnToKobo($value);
                    if ($kobo === null) {
                        $fail('The electricity amount must be a valid positive NGN figure with at most 2 decimal places.');
                    }
                },
            ],
            'customer_phone' => [
                'nullable',
                function (string $attribute, mixed $value, Closure $fail): void {
                    if ($value !== null && $value !== '' && NigerianPhone::normalize($value) === null) {
                        $fail('Enter a valid 11-digit Nigerian phone number.');
                    }
                },
            ],
        ];
    }

    public function normalizedMeterNumber(): string
    {
        $meter = ValidateElectricityMeterRequest::normalizeMeterNumber($this->validated('meter_number'));
        if ($meter === null) {
            throw new \InvalidArgumentException('Validated meter number could not be normalized.');
        }

        return $meter;
    }

    public function amountKobo(): int
    {
        $kobo = InitializePaystackDepositRequest::parseNgnToKobo($this->validated('amount'));
        if ($kobo === null || $kobo <= 0) {
            throw new \InvalidArgumentException('Validated electricity amount could not be converted to kobo.');
        }

        return $kobo;
    }

    public function normalizedCustomerPhone(): ?string
    {
        $raw = $this->validated('customer_phone');
        if ($raw === null || $raw === '') {
            return null;
        }

        return NigerianPhone::normalize($raw);
    }
}
