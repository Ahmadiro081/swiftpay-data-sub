<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * Read-only representation of customer/reseller withdrawal records.
 *
 * Processing (fund reservation, bank transfer disbursement, and release/refund)
 * remains disabled in the current backend architecture.
 */
class Withdrawal extends Model
{
    use HasUuids;

    public const STATUS_PENDING = 'pending';
    public const STATUS_APPROVED = 'approved';
    public const STATUS_REJECTED = 'rejected';

    protected $fillable = [
        'reference',
        'idempotency_key',
        'user_id',
        'wallet_id',
        'amount_kobo',
        'fee_kobo',
        'bank_name',
        'account_number',
        'account_name',
        'status',
        'reviewed_by',
        'review_reason',
        'processed_at',
    ];

    protected function casts(): array
    {
        return [
            'amount_kobo' => 'integer',
            'fee_kobo' => 'integer',
            'processed_at' => 'datetime',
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

    public function reviewer(): BelongsTo
    {
        return $this->belongsTo(User::class, 'reviewed_by');
    }
}
