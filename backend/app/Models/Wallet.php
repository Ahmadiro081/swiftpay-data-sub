<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Wallet extends Model
{
    use HasUuids;

    protected $fillable = [
        'user_id',
        'currency',
        'available_balance_kobo',
        'ledger_balance_kobo',
        'locked_balance_kobo',
        'status',
    ];

    protected function casts(): array
    {
        return [
            'available_balance_kobo' => 'integer',
            'ledger_balance_kobo' => 'integer',
            'locked_balance_kobo' => 'integer',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }
}