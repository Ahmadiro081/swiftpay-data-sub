<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;

class Deposit extends Model
{
    use HasUuids;

    public const CHANNEL_PAYSTACK = 'paystack';
    public const CHANNEL_BANK_TRANSFER = 'bank_transfer';

    public const STATUS_PENDING = 'pending';
    public const STATUS_APPROVED = 'approved';
    public const STATUS_REJECTED = 'rejected';
    public const STATUS_EXPIRED = 'expired';

    protected $fillable = [
        'reference',
        'idempotency_key',
        'user_id',
        'wallet_id',
        'amount_kobo',
        'fee_kobo',
        'net_amount_kobo',
        'channel',
        'status',
        'gateway_reference',
        'note',
        'verified_at',
    ];

    protected function casts(): array
    {
        return [
            'amount_kobo' => 'integer',
            'fee_kobo' => 'integer',
            'net_amount_kobo' => 'integer',
            'verified_at' => 'datetime',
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

    public function payments(): HasMany
    {
        return $this->hasMany(Payment::class);
    }

    public function latestPayment(): HasOne
    {
        return $this->hasOne(Payment::class)->latestOfMany();
    }
}
