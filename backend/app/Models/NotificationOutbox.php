<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class NotificationOutbox extends Model
{
    use HasUuids;

    protected $table = 'notification_outbox';

    public const CHANNEL_SMS = 'sms';
    public const CHANNEL_EMAIL = 'email';

    /**
     * @var list<string>
     */
    public const SUPPORTED_CHANNELS = [
        self::CHANNEL_SMS,
        self::CHANNEL_EMAIL,
    ];

    public const STATUS_PENDING = 'pending';
    public const STATUS_PROCESSING = 'processing';
    public const STATUS_SENT = 'sent';
    public const STATUS_RETRYABLE = 'retryable';
    public const STATUS_FAILED = 'failed';

    /**
     * @var list<string>
     */
    public const TERMINAL_STATUSES = [
        self::STATUS_SENT,
        self::STATUS_FAILED,
    ];

    /**
     * Keep encrypted recipient and message payloads excluded from default serialization.
     *
     * @var list<string>
     */
    protected $hidden = [
        'recipient',
        'payload',
    ];

    protected $fillable = [
        'reference',
        'idempotency_key',
        'user_id',
        'channel',
        'event_type',
        'recipient',
        'recipient_masked',
        'subject',
        'payload',
        'is_sensitive',
        'status',
        'provider_name',
        'provider_message_id',
        'attempts',
        'max_attempts',
        'next_attempt_at',
        'dispatched_at',
        'sent_at',
        'failed_at',
        'last_error_code',
        'last_error_message',
        'related_entity_type',
        'related_entity_id',
        'metadata',
    ];

    protected function casts(): array
    {
        return [
            'recipient' => 'encrypted',
            'payload' => 'encrypted:array',
            'is_sensitive' => 'boolean',
            'attempts' => 'integer',
            'max_attempts' => 'integer',
            'next_attempt_at' => 'datetime',
            'dispatched_at' => 'datetime',
            'sent_at' => 'datetime',
            'failed_at' => 'datetime',
            'metadata' => 'array',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function isTerminal(): bool
    {
        return in_array($this->status, self::TERMINAL_STATUSES, true);
    }
}
