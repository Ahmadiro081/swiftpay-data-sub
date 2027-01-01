<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ElectricityOrder extends Model
{
    use HasUuids;

    public const STATUS_PENDING = 'Pending';
    public const STATUS_SUCCESSFUL = 'Successful';
    public const STATUS_FAILED = 'Failed';
    public const STATUS_REVERSED = 'Reversed';

    /**
     * Exclude plaintext or encrypted token columns from default serialization.
     *
     * @var list<string>
     */
    protected $hidden = [
        'token',
        'encrypted_token',
    ];

    protected $fillable = [
        'reference',
        'idempotency_key',
        'user_id',
        'electricity_provider_id',
        'disco_code',
        'meter_number',
        'meter_type',
        'customer_name',
        'customer_address',
        'customer_phone',
        'amount_kobo',
        'fee_kobo',
        'total_charged_kobo',
        'status',
        'provider_name',
        'provider_reference',
        'token',
        'encrypted_token',
        'units',
        'debit_transaction_id',
        'reversal_transaction_id',
        'reconciliation_required',
        'metadata',
        'completed_at',
    ];

    protected function casts(): array
    {
        return [
            'amount_kobo' => 'integer',
            'fee_kobo' => 'integer',
            'total_charged_kobo' => 'integer',
            'encrypted_token' => 'encrypted',
            'reconciliation_required' => 'boolean',
            'metadata' => 'array',
            'completed_at' => 'datetime',
        ];
    }

    public function getTokenAttribute(?string $value): ?string
    {
        $encrypted = $this->getAttributeValue('encrypted_token');
        if (is_string($encrypted) && $encrypted !== '') {
            return $encrypted;
        }

        return $value;
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function provider(): BelongsTo
    {
        return $this->belongsTo(ElectricityProvider::class, 'electricity_provider_id');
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
