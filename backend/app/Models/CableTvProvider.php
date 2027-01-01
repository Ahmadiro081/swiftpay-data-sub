<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class CableTvProvider extends Model
{
    use HasUuids;

    public const CODE_DSTV = 'DSTV';
    public const CODE_GOTV = 'GOTV';
    public const CODE_STARTIMES = 'STARTIMES';

    /**
     * @var list<string>
     */
    public const SUPPORTED_CODES = [
        self::CODE_DSTV,
        self::CODE_GOTV,
        self::CODE_STARTIMES,
    ];

    public const SUBSCRIPTION_RENEW = 'renew';
    public const SUBSCRIPTION_CHANGE = 'change';

    /**
     * @var list<string>
     */
    public const SUBSCRIPTION_TYPES = [
        self::SUBSCRIPTION_RENEW,
        self::SUBSCRIPTION_CHANGE,
    ];

    protected $fillable = [
        'code',
        'name',
        'short_name',
        'provider_code',
        'supports_renewal',
        'supports_bouquet_change',
        'service_fee_kobo',
        'active',
    ];

    protected function casts(): array
    {
        return [
            'supports_renewal' => 'boolean',
            'supports_bouquet_change' => 'boolean',
            'service_fee_kobo' => 'integer',
            'active' => 'boolean',
        ];
    }

    public function packages(): HasMany
    {
        return $this->hasMany(CableTvPackage::class);
    }

    public function orders(): HasMany
    {
        return $this->hasMany(CableTvOrder::class);
    }

    public function supportsSubscriptionType(string $subscriptionType): bool
    {
        return match (strtolower(trim($subscriptionType))) {
            self::SUBSCRIPTION_RENEW => (bool) $this->supports_renewal,
            self::SUBSCRIPTION_CHANGE => (bool) $this->supports_bouquet_change,
            default => false,
        };
    }
}
