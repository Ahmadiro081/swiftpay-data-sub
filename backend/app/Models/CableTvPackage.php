<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class CableTvPackage extends Model
{
    use HasUuids;

    protected $fillable = [
        'cable_tv_provider_id',
        'code',
        'name',
        'provider_package_code',
        'duration_months',
        'validity_days',
        'price_kobo',
        'fee_kobo',
        'description',
        'active',
    ];

    protected function casts(): array
    {
        return [
            'duration_months' => 'integer',
            'validity_days' => 'integer',
            'price_kobo' => 'integer',
            'fee_kobo' => 'integer',
            'active' => 'boolean',
        ];
    }

    public function provider(): BelongsTo
    {
        return $this->belongsTo(CableTvProvider::class, 'cable_tv_provider_id');
    }

    public function orders(): HasMany
    {
        return $this->hasMany(CableTvOrder::class);
    }

    public function resolveServiceFeeKobo(CableTvProvider $provider): int
    {
        if ($this->fee_kobo !== null) {
            return max(0, (int) $this->fee_kobo);
        }

        return max(0, (int) $provider->service_fee_kobo);
    }
}
