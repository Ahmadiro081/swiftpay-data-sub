<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class EducationPinOrder extends Model
{
    use HasUuids;

    public const STATUS_PENDING = 'Pending';
    public const STATUS_SUCCESSFUL = 'Successful';
    public const STATUS_FAILED = 'Failed';
    public const STATUS_REVERSED = 'Reversed';

    /**
     * Keep encrypted PIN payloads excluded from default model serialization.
     *
     * @var list<string>
     */
    protected $hidden = [
        'delivered_pins',
    ];

    protected $fillable = [
        'reference',
        'idempotency_key',
        'user_id',
        'education_pin_provider_id',
        'education_pin_product_id',
        'provider_code',
        'product_code',
        'product_name',
        'exam_type',
        'exam_session',
        'quantity',
        'profile_code',
        'customer_phone',
        'unit_price_kobo',
        'amount_kobo',
        'fee_kobo',
        'total_charged_kobo',
        'status',
        'provider_name',
        'provider_reference',
        'delivered_pins',
        'pin_count',
        'debit_transaction_id',
        'reversal_transaction_id',
        'reconciliation_required',
        'metadata',
        'completed_at',
    ];

    protected function casts(): array
    {
        return [
            'quantity' => 'integer',
            'unit_price_kobo' => 'integer',
            'amount_kobo' => 'integer',
            'fee_kobo' => 'integer',
            'total_charged_kobo' => 'integer',
            'delivered_pins' => 'encrypted:array',
            'pin_count' => 'integer',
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
        return $this->belongsTo(EducationPinProvider::class, 'education_pin_provider_id');
    }

    public function product(): BelongsTo
    {
        return $this->belongsTo(EducationPinProduct::class, 'education_pin_product_id');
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
