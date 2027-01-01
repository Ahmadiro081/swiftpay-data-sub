<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class EducationPinProduct extends Model
{
    use HasUuids;

    protected $fillable = [
        'education_pin_provider_id',
        'code',
        'name',
        'description',
        'exam_type',
        'exam_session',
        'provider_product_code',
        'requires_profile_code',
        'min_quantity',
        'max_quantity',
        'price_kobo',
        'fee_kobo',
        'active',
    ];

    protected function casts(): array
    {
        return [
            'requires_profile_code' => 'boolean',
            'min_quantity' => 'integer',
            'max_quantity' => 'integer',
            'price_kobo' => 'integer',
            'fee_kobo' => 'integer',
            'active' => 'boolean',
        ];
    }

    public function provider(): BelongsTo
    {
        return $this->belongsTo(EducationPinProvider::class, 'education_pin_provider_id');
    }

    public function orders(): HasMany
    {
        return $this->hasMany(EducationPinOrder::class);
    }

    public function resolveServiceFeeKobo(EducationPinProvider $provider): int
    {
        if ($this->fee_kobo !== null) {
            return max(0, (int) $this->fee_kobo);
        }

        return max(0, (int) $provider->service_fee_kobo);
    }
}
