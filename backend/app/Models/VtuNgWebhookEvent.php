<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class VtuNgWebhookEvent extends Model
{
    use HasUuids;

    public const STATUS_RECEIVED = 'received';
    public const STATUS_PROCESSED = 'processed';
    public const STATUS_IGNORED_STALE = 'ignored_stale';
    public const STATUS_UNMATCHED = 'unmatched';
    public const STATUS_FAILED = 'failed';

    protected $fillable = [
        'event_hash',
        'delivery_id',
        'event',
        'provider_idempotency_key',
        'provider_reference',
        'vtu_order_id',
        'status',
        'outcome',
        'note',
        'processed_at',
    ];

    protected function casts(): array
    {
        return [
            'processed_at' => 'datetime',
        ];
    }

    public function vtuOrder(): BelongsTo
    {
        return $this->belongsTo(VtuOrder::class, 'vtu_order_id');
    }
}
