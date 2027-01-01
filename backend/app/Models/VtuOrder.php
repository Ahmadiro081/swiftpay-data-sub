<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class VtuOrder extends Model
{
    use HasUuids;

    public const SERVICE_AIRTIME = 'airtime';
    public const SERVICE_DATA = 'data';

    public const STATUS_PENDING = 'Pending';
    public const STATUS_SUCCESSFUL = 'Successful';
    public const STATUS_FAILED = 'Failed';
    public const STATUS_REVERSED = 'Reversed';

    protected $fillable = [
        'reference',
        'idempotency_key',
        'user_id',
        'product_id',
        'service',
        'network',
        'recipient',
        'amount_kobo',
        'fee_kobo',
        'total_charged_kobo',
        'reseller_margin_kobo',
        'status',
        'provider_reference',
        'metadata',
        'completed_at',
    ];

    protected function casts(): array
    {
        return [
            'amount_kobo' => 'integer',
            'fee_kobo' => 'integer',
            'total_charged_kobo' => 'integer',
            'reseller_margin_kobo' => 'integer',
            'metadata' => 'array',
            'completed_at' => 'datetime',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(VtuProduct::class, 'product_id');
    }

    public function walletTransactions(): HasMany
    {
        return $this->hasMany(WalletTransaction::class, 'related_order_id');
    }
}
