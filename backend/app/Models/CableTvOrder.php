<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class CableTvOrder extends Model
{
    use HasUuids;

    public const STATUS_PENDING = 'Pending';
    public const STATUS_SUCCESSFUL = 'Successful';
    public const STATUS_FAILED = 'Failed';
    public const STATUS_REVERSED = 'Reversed';

    protected $fillable = [
        'reference',
        'idempotency_key',
        'user_id',
        'cable_tv_provider_id',
        'cable_tv_package_id',
        'provider_code',
        'package_code',
        'package_name',
        'subscription_type',
        'duration_months',
        'smartcard_number',
        'customer_name',
        'customer_status',
        'current_bouquet',
        'customer_phone',
        'amount_kobo',
        'fee_kobo',
        'total_charged_kobo',
        'status',
        'provider_name',
        'provider_reference',
        'debit_transaction_id',
        'reversal_transaction_id',
        'reconciliation_required',
        'metadata',
        'completed_at',
    ];

    protected function casts(): array
    {
        return [
            'duration_months' => 'integer',
            'amount_kobo' => 'integer',
            'fee_kobo' => 'integer',
            'total_charged_kobo' => 'integer',
            'reconciliation_required' => 'boolean',
            'metadata' => 'array',
            'completed_at' => 'datetime',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function provider(): BelongsTo
    {
        return $this->belongsTo(CableTvProvider::class, 'cable_tv_provider_id');
    }

    public function package(): BelongsTo
    {
        return $this->belongsTo(CableTvPackage::class, 'cable_tv_package_id');
    }

    public function debitTransaction(): BelongsTo
    {
        return $this->belongsTo(WalletTransaction::class, 'debit_transaction_id');
    }

    public function reversalTransaction(): BelongsTo
    {
        return $this->belongsTo(WalletTransaction::class, 'reversal_transaction_id');
    }
}
