<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ResellerProfile extends Model
{
    use HasUuids;

    public const LEVEL_STANDARD = 'Standard';
    public const LEVEL_AGENT = 'Agent';
    public const LEVEL_PREMIUM_AGENT = 'Premium Agent';
    public const LEVEL_ENTERPRISE = 'Enterprise';

    /**
     * @var list<string>
     */
    public const SUPPORTED_LEVELS = [
        self::LEVEL_STANDARD,
        self::LEVEL_AGENT,
        self::LEVEL_PREMIUM_AGENT,
        self::LEVEL_ENTERPRISE,
    ];

    protected $fillable = [
        'user_id',
        'reseller_level',
        'business_name',
        'api_access_enabled',
        'webhook_url',
    ];

    protected function casts(): array
    {
        return [
            'api_access_enabled' => 'boolean',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
