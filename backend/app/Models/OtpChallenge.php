<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class OtpChallenge extends Model
{
    use HasUuids;

    public const CHANNEL_SMS = 'sms';
    public const CHANNEL_EMAIL = 'email';

    /**
     * @var list<string>
     */
    public const SUPPORTED_CHANNELS = [
        self::CHANNEL_SMS,
        self::CHANNEL_EMAIL,
    ];

    public const PURPOSE_ACCOUNT_VERIFICATION = 'account_verification';
    public const PURPOSE_EMAIL_VERIFICATION = 'email_verification';
    public const PURPOSE_PHONE_VERIFICATION = 'phone_verification';
    public const PURPOSE_LOGIN_2FA = 'login_2fa';
    public const PURPOSE_TRANSACTION_SECURITY = 'transaction_security';
    public const PURPOSE_PASSWORD_RESET = 'password_reset';

    /**
     * @var list<string>
     */
    public const SUPPORTED_PURPOSES = [
        self::PURPOSE_ACCOUNT_VERIFICATION,
        self::PURPOSE_EMAIL_VERIFICATION,
        self::PURPOSE_PHONE_VERIFICATION,
        self::PURPOSE_LOGIN_2FA,
        self::PURPOSE_TRANSACTION_SECURITY,
        self::PURPOSE_PASSWORD_RESET,
    ];

    /**
     * Never serialize OTP hashes or destination hashes.
     *
     * @var list<string>
     */
    protected $hidden = [
        'otp_hash',
        'destination_hash',
    ];

    protected $fillable = [
        'user_id',
        'purpose',
        'channel',
        'destination_hash',
        'destination_masked',
        'otp_hash',
        'attempts',
        'max_attempts',
        'expires_at',
        'resend_available_at',
        'consumed_at',
        'invalidated_at',
        'ip_address',
        'user_agent',
        'metadata',
    ];

    protected function casts(): array
    {
        return [
            'attempts' => 'integer',
            'max_attempts' => 'integer',
            'expires_at' => 'datetime',
            'resend_available_at' => 'datetime',
            'consumed_at' => 'datetime',
            'invalidated_at' => 'datetime',
            'metadata' => 'array',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function isActive(): bool
    {
        return $this->consumed_at === null
            && $this->invalidated_at === null
            && $this->expires_at !== null
            && $this->expires_at->isFuture()
            && $this->attempts < $this->max_attempts;
    }
}
