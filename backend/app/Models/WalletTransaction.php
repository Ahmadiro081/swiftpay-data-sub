<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use LogicException;

class WalletTransaction extends Model
{
    use HasUuids;

    public const DIRECTION_CREDIT = 'credit';
    public const DIRECTION_DEBIT = 'debit';

    public const SOURCE_DEPOSIT_PAYSTACK = 'deposit_paystack';
    public const SOURCE_DEPOSIT_BANK_TRANSFER = 'deposit_bank_transfer';
    public const SOURCE_VTU_DATA = 'vtu_data_purchase';
    public const SOURCE_VTU_AIRTIME = 'vtu_airtime_purchase';
    public const SOURCE_VTU_BILL = 'vtu_bill_purchase';
    public const SOURCE_COMMISSION_PAYOUT = 'commission_payout';
    public const SOURCE_WITHDRAWAL = 'withdrawal';
    public const SOURCE_ORDER_REVERSAL = 'order_reversal';
    public const SOURCE_ADMIN_ADJUSTMENT = 'admin_adjustment';
    public const SOURCE_FIRST_DEPOSIT_BONUS = 'first_deposit_bonus';

    public const STATUS_PENDING = 'Pending';
    public const STATUS_SUCCESSFUL = 'Successful';
    public const STATUS_FAILED = 'Failed';
    public const STATUS_REVERSED = 'Reversed';

    protected $fillable = [
        'wallet_id',
        'user_id',
        'reference',
        'idempotency_key',
        'direction',
        'source',
        'amount_kobo',
        'balance_before_kobo',
        'balance_after_kobo',
        'status',
        'description',
        'related_order_id',
    ];

    protected function casts(): array
    {
        return [
            'amount_kobo' => 'integer',
            'balance_before_kobo' => 'integer',
            'balance_after_kobo' => 'integer',
        ];
    }

    protected static function booted(): void
    {
        static::updating(function (): void {
            throw new LogicException('Wallet transactions are immutable ledger records and cannot be updated.');
        });

        static::deleting(function (): void {
            throw new LogicException('Wallet transactions are immutable ledger records and cannot be deleted.');
        });
    }

    public function wallet(): BelongsTo
    {
        return $this->belongsTo(Wallet::class);
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}
