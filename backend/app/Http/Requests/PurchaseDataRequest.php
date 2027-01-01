<?php

namespace App\Http\Requests;

use App\Models\VtuProduct;
use App\Support\NigerianPhone;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class PurchaseDataRequest extends FormRequest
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
        return [
            'product_code' => ['required_without:product_id', 'nullable', 'string', 'max:64'],
            'product_id' => ['required_without:product_code', 'nullable', 'uuid'],
            'network' => ['nullable', 'string', Rule::in(VtuProduct::SUPPORTED_NETWORKS)],
            'phone' => [
                'required',
                function (string $attribute, mixed $value, Closure $fail): void {
                    if (NigerianPhone::normalize($value) === null) {
                        $fail('Enter a valid 11-digit Nigerian phone number.');
                    }
                },
            ],
        ];
    }

    public function normalizedPhone(): string
    {
        $phone = NigerianPhone::normalize($this->validated('phone'));
        if ($phone === null) {
            throw new \InvalidArgumentException('Validated phone number could not be normalized.');
        }

        return $phone;
    }
}
