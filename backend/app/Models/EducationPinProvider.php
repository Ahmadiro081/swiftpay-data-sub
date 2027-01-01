<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class EducationPinProvider extends Model
{
    use HasUuids;

    public const CODE_WAEC = 'WAEC';
    public const CODE_NECO = 'NECO';
    public const CODE_JAMB = 'JAMB';

    /**
     * @var list<string>
     */
    public const SUPPORTED_CODES = [
        self::CODE_WAEC,
        self::CODE_NECO,
        self::CODE_JAMB,
    ];

    protected $fillable = [
        'code',
        'name',
        'short_name',
        'description',
        'provider_code',
        'service_fee_kobo',
        'active',
    ];

    protected function casts(): array
    {
        return [
            'service_fee_kobo' => 'integer',
            'active' => 'boolean',
        ];
    }

    public function products(): HasMany
    {
        return $this->hasMany(EducationPinProduct::class);
    }

    public function orders(): HasMany
    {
        return $this->hasMany(EducationPinOrder::class);
    }
}
