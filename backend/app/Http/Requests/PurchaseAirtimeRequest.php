<?php

namespace App\Http\Requests;

use App\Models\VtuProduct;
use App\Support\NigerianPhone;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class PurchaseAirtimeRequest extends FormRequest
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
        $minNgn = max(1, (int) config('services.vtu.min_airtime_ngn', 50));
        $maxNgn = max($minNgn, (int) config('services.vtu.max_airtime_ngn', 50000));
        $minKobo = $minNgn * 100;
        $maxKobo = $maxNgn * 100;

        return [
            'network' => ['required', 'string', Rule::in(VtuProduct::SUPPORTED_NETWORKS)],
            'phone' => [
                'required',
                function (string $attribute, mixed $value, Closure $fail): void {
                    if (NigerianPhone::normalize($value) === null) {
                        $fail('Enter a valid 11-digit Nigerian phone number.');
                    }
                },
            ],
            'amount' => [
                'required',
                function (string $attribute, mixed $value, Closure $fail) use ($minNgn, $maxNgn, $minKobo, $maxKobo): void {
                    $kobo = InitializePaystackDepositRequest::parseNgnToKobo($value);

                    if ($kobo === null) {
                        $fail('The airtime amount must be a valid NGN figure with at most 2 decimal places.');
                        return;
                    }

                    if ($kobo < $minKobo) {
                        $fail(sprintf('Minimum airtime purchase is ₦%s.', number_format($minNgn)));
                        return;
                    }

                    if ($kobo > $maxKobo) {
                        $fail(sprintf('Maximum single airtime purchase is ₦%s.', number_format($maxNgn)));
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

    public function amountKobo(): int
    {
        $kobo = InitializePaystackDepositRequest::parseNgnToKobo($this->validated('amount'));
        if ($kobo === null || $kobo <= 0) {
            throw new \InvalidArgumentException('Validated airtime amount could not be converted to kobo.');
        }

        return $kobo;
    }
}
