<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class IpBlock extends Model
{
    use HasUuids;

    public const TYPE_TEMPORARY = 'temporary';
    public const TYPE_PERMANENT = 'permanent';

    public const TYPES = [
        self::TYPE_TEMPORARY,
        self::TYPE_PERMANENT,
    ];

    protected $fillable = [
        'ip_address',
        'ip_masked',
        'block_type',
        'reason',
        'blocked_by_user_id',
        'expires_at',
        'unblocked_at',
        'unblocked_by_user_id',
    ];

    protected function casts(): array
    {
        return [
            'expires_at' => 'datetime',
            'unblocked_at' => 'datetime',
        ];
    }

    public function blockedBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'blocked_by_user_id');
    }

    public function unblockedBy(): BelongsTo
    {
        return $this->belongsTo(User::class, 'unblocked_by_user_id');
    }

    public function scopeActive(Builder $query): Builder
    {
        return $query
            ->whereNull('unblocked_at')
            ->where(function (Builder $q): void {
                $q->whereNull('expires_at')
                    ->orWhere('expires_at', '>', now());
            });
    }
}
