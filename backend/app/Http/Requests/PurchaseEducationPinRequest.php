<?php

namespace App\Http\Requests;

use App\Models\EducationPinProvider;
use App\Support\NigerianPhone;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class PurchaseEducationPinRequest extends FormRequest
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

        if (is_string($this->input('profile_code'))) {
            $this->merge([
                'profile_code' => strtoupper(preg_replace('/\s+/', '', trim($this->input('profile_code'))) ?? ''),
            ]);
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'provider_code' => ['required', 'string', Rule::in(EducationPinProvider::SUPPORTED_CODES)],
            'product_code' => ['required_without:product_id', 'nullable', 'string', 'max:64'],
            'product_id' => ['required_without:product_code', 'nullable', 'uuid'],
            'quantity' => ['nullable', 'integer', 'min:1', 'max:10'],
            'profile_code' => ['nullable', 'string', 'regex:/^[A-Z0-9]{8,20}$/'],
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

    public function resolvedQuantity(): int
    {
        $qty = $this->validated('quantity');

        return $qty !== null ? (int) $qty : 1;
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
