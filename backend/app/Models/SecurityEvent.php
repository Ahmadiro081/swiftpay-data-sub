<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class SecurityEvent extends Model
{
    use HasUuids;

    public const UPDATED_AT = null;

    public const SEVERITY_INFO = 'info';
    public const SEVERITY_WARNING = 'warning';
    public const SEVERITY_CRITICAL = 'critical';

    public const SEVERITIES = [
        self::SEVERITY_INFO,
        self::SEVERITY_WARNING,
        self::SEVERITY_CRITICAL,
    ];

    public const EVENT_PIN_LOCKOUT = 'transaction_pin.lockout';
    public const EVENT_PAYSTACK_INVALID_SIGNATURE = 'webhook.paystack.invalid_signature';
    public const EVENT_SESSION_REVOKED = 'session.revoked';
    public const EVENT_IP_BLOCKED = 'ip.blocked';
    public const EVENT_IP_UNBLOCKED = 'ip.unblocked';

    protected $fillable = [
        'event_type',
        'severity',
        'actor_user_id',
        'target_user_id',
        'source_ip',
        'metadata',
        'created_at',
    ];

    protected function casts(): array
    {
        return [
            'metadata' => 'array',
            'created_at' => 'datetime',
        ];
    }

    public function actor(): BelongsTo
    {
        return $this->belongsTo(User::class, 'actor_user_id');
    }

    public function target(): BelongsTo
    {
        return $this->belongsTo(User::class, 'target_user_id');
    }
}
