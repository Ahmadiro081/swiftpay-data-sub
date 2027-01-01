<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class VirtualAccount extends Model
{
    use HasUuids;

    public const PROVIDER_MONNIFY = 'monnify';
    public const PROVIDER_PAYSTACK = 'paystack';

    public const STATUS_PENDING = 'pending';
    public const STATUS_ACTIVE = 'active';
    public const STATUS_INACTIVE = 'inactive';
    public const STATUS_SUSPENDED = 'suspended';
    public const STATUS_FAILED = 'failed';

    protected $fillable = [
        'user_id',
        'wallet_id',
        'provider',
        'environment',
        'account_reference',
        'account_name',
        'account_number',
        'bank_name',
        'bank_code',
        'currency',
        'status',
        'provider_metadata',
        'assigned_at',
    ];

    protected function casts(): array
    {
        return [
            'provider_metadata' => 'array',
            'assigned_at' => 'datetime',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function wallet(): BelongsTo
    {
        return $this->belongsTo(Wallet::class);
    }
}
