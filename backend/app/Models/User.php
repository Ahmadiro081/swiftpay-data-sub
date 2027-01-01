<?php

namespace App\Models;

use App\Contracts\Integrations\EmailNotificationProviderInterface;
use App\Services\Notifications\Email\BrandedEmailTemplate;
use Database\Factories\UserFactory;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Laravel\Sanctum\HasApiTokens;

#[Fillable([
    'full_name',
    'email',
    'phone',
    'gender',
    'google_id',
    'last_login_at',
    'password',
    'role',
    'status',
    'state',
    'referral_code',
    'referred_by',
    'transaction_pin_hash',
    'two_factor_enabled',
    'paystack_customer_code',
    'paystack_dva_status',
    'paystack_dva_note',
])]
#[Hidden([
    'password',
    'remember_token',
    'transaction_pin_hash',
])]
class User extends Authenticatable
{
    use HasApiTokens, HasFactory, HasUuids, Notifiable;

    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'kyc_verified_at' => 'datetime',
            'last_login_at' => 'datetime',
            'password' => 'hashed',
            'two_factor_enabled' => 'boolean',
        ];
    }

    /**
     * Associated reseller profile when the user has a reseller role.
     */
    public function resellerProfile(): HasOne
    {
        return $this->hasOne(ResellerProfile::class);
    }

    /**
     * Suspend the account and immediately revoke all active Sanctum API tokens.
     */
    public function suspendAndRevokeTokens(): void
    {
        $this->status = 'Suspended';
        $this->save();
        $this->tokens()->delete();
    }

    /**
     * Send password reset email through the configured transactional email provider (Brevo),
     * never falling back silently to Laravel's default log mailer.
     */
    public function sendPasswordResetNotification($token): void
    {
        $email = $this->getEmailForPasswordReset();
        if (! is_string($email) || trim($email) === '') {
            return;
        }

        $callback = ResetPassword::$createUrlCallback;
        if (is_callable($callback)) {
            $resetUrl = (string) $callback($this, (string) $token);
        } else {
            $configured = trim((string) config('app.frontend_url', 'https://swiftpaydatasub.com.ng'));
            if (
                $configured === ''
                || (app()->environment('production') && preg_match('/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i', $configured) === 1)
            ) {
                $configured = 'https://swiftpaydatasub.com.ng';
            }
            $resetUrl = rtrim($configured, '/')
                . '/forgot-password?token=' . urlencode((string) $token)
                . '&email=' . urlencode($email);
        }

        $expireMinutes = (int) config('auth.passwords.users.expire', 60);
        $recipientName = trim((string) ($this->full_name ?? 'Customer')) ?: 'Customer';

        $textBody = "Hello {$recipientName},\n\n"
            . "We received a request to reset your SWIFTPAY DATA SUB password.\n\n"
            . "Reset your password using this link:\n{$resetUrl}\n\n"
            . "This link expires in {$expireMinutes} minutes and can only be used once.\n"
            . "If you did not request a password reset, please ignore this email.\n\n"
            . 'SWIFTPAY DATA SUB';

        $htmlBody = BrandedEmailTemplate::render([
            'heading' => 'Reset your password',
            'preheader' => "Use this single-use link to reset your password (expires in {$expireMinutes} minutes).",
            'greeting' => "Hello {$recipientName},",
            'paragraphs' => [
                'We received a request to reset your account password. Click the button below to choose a new password.',
            ],
            'ctaLabel' => 'Reset Password',
            'ctaUrl' => $resetUrl,
            'footnote' => "This single-use link expires in {$expireMinutes} minutes. If you did not request this, ignore this email or secure your account.",
        ]);

        app(EmailNotificationProviderInterface::class)->send(
            recipientEmail: $email,
            subject: 'Password reset request',
            textBody: $textBody,
            htmlBody: $htmlBody,
        );
    }
}