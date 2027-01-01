<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class ElectricityProvider extends Model
{
    use HasUuids;

    public const METER_TYPE_PREPAID = 'prepaid';
    public const METER_TYPE_POSTPAID = 'postpaid';

    /**
     * @var list<string>
     */
    public const METER_TYPES = [
        self::METER_TYPE_PREPAID,
        self::METER_TYPE_POSTPAID,
    ];

    protected $fillable = [
        'code',
        'name',
        'short_name',
        'states_covered',
        'provider_code',
        'supports_prepaid',
        'supports_postpaid',
        'min_amount_kobo',
        'max_amount_kobo',
        'service_fee_kobo',
        'active',
    ];

    protected function casts(): array
    {
        return [
            'supports_prepaid' => 'boolean',
            'supports_postpaid' => 'boolean',
            'min_amount_kobo' => 'integer',
            'max_amount_kobo' => 'integer',
            'service_fee_kobo' => 'integer',
            'active' => 'boolean',
        ];
    }

    public function orders(): HasMany
    {
        return $this->hasMany(ElectricityOrder::class);
    }

    public function supportsMeterType(string $meterType): bool
    {
        return match (strtolower(trim($meterType))) {
            self::METER_TYPE_PREPAID => (bool) $this->supports_prepaid,
            self::METER_TYPE_POSTPAID => (bool) $this->supports_postpaid,
            default => false,
        };
    }
}
