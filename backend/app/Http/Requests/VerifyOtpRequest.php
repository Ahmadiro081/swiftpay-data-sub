<?php

namespace App\Http\Requests;

use App\Models\OtpChallenge;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class VerifyOtpRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user() !== null;
    }

    protected function prepareForValidation(): void
    {
        if (is_string($this->input('channel'))) {
            $this->merge(['channel' => strtolower(trim($this->input('channel')))]);
        }

        if (is_string($this->input('purpose'))) {
            $this->merge(['purpose' => strtolower(trim($this->input('purpose')))]);
        }

        $rawCode = $this->input('code') ?? $this->input('otp');
        if (is_scalar($rawCode)) {
            $this->merge(['code' => trim((string) $rawCode)]);
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'channel' => ['required', 'string', Rule::in(OtpChallenge::SUPPORTED_CHANNELS)],
            'purpose' => ['required', 'string', Rule::in(OtpChallenge::SUPPORTED_PURPOSES)],
            'code' => ['required', 'string', 'regex:/^\d{4,8}$/'],
        ];
    }
}
