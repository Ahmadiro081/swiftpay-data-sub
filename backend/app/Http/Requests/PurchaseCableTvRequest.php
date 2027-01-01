<?php

namespace App\Http\Requests;

use App\Models\CableTvProvider;
use App\Support\NigerianPhone;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class PurchaseCableTvRequest extends FormRequest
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

        if (is_string($this->input('subscription_type'))) {
            $this->merge([
                'subscription_type' => strtolower(trim($this->input('subscription_type'))),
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
            'package_code' => ['required_without:package_id', 'nullable', 'string', 'max:64'],
            'package_id' => ['required_without:package_code', 'nullable', 'uuid'],
            'smartcard_number' => [
                'required',
                function (string $attribute, mixed $value, Closure $fail): void {
                    if (ValidateCableTvSmartcardRequest::normalizeSmartcardNumber($value) === null) {
                        $fail('Enter a valid smartcard / IUC number (8 to 16 digits).');
                    }
                },
            ],
            'subscription_type' => ['nullable', 'string', Rule::in(CableTvProvider::SUBSCRIPTION_TYPES)],
            'duration_months' => ['nullable', 'integer', 'min:1', 'max:12'],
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

    public function normalizedSmartcardNumber(): string
    {
        $number = ValidateCableTvSmartcardRequest::normalizeSmartcardNumber($this->validated('smartcard_number'));
        if ($number === null) {
            throw new \InvalidArgumentException('Validated smartcard number could not be normalized.');
        }

        return $number;
    }

    public function subscriptionType(): string
    {
        $type = $this->validated('subscription_type');

        return is_string($type) && $type !== '' ? $type : CableTvProvider::SUBSCRIPTION_CHANGE;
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
