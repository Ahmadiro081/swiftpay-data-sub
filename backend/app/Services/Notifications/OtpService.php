<?php

namespace App\Services\Notifications;

use App\Contracts\Integrations\SmsProviderInterface;
use App\Services\Notifications\Email\BrandedEmailTemplate;
use App\Exceptions\OtpException;
use App\Models\NotificationOutbox;
use App\Models\OtpChallenge;
use App\Models\User;
use App\Support\NigerianPhone;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

class OtpService
{
    private static ?string $dummyHash = null;

    public function __construct(
        private readonly NotificationOutboxService $outboxService,
        private readonly NotificationResponseNormalizer $normalizer,
    ) {}

    /**
     * Generate a cryptographically secure OTP, persist ONLY its salted hash, enqueue an encrypted
     * sensitive outbox entry inside the DB transaction, and dispatch outside the DB transaction.
     *
     * Never returns or logs the plaintext OTP.
     *
     * @return array{
     *     channel: string,
     *     purpose: string,
     *     destination_masked: string,
     *     expires_in_seconds: int,
     *     resend_cooldown_seconds: int,
     *     delivery_status: string
     * }
     */
    public function requestOtp(
        User $user,
        string $channel,
        string $purpose,
        ?string $ipAddress = null,
        ?string $userAgent = null,
    ): array {
        $channel = strtolower(trim($channel));
        $purpose = strtolower(trim($purpose));

        $this->assertSupportedChannelAndPurpose($channel, $purpose);

        if (strtolower(trim((string) $user->status)) === 'suspended') {
            throw new OtpException(
                'Your account has been suspended. Contact support.',
                'account_suspended',
                403,
            );
        }

        $destination = $this->resolveUserDestination($user, $channel);
        if ($destination === null) {
            throw new OtpException(
                'No valid contact destination is configured for the selected channel.',
                'destination_unavailable',
                422,
            );
        }

        $destinationHash = $this->hashDestination($channel, $destination);
        $destinationMasked = $channel === OtpChallenge::CHANNEL_SMS
            ? $this->normalizer->maskPhone($destination)
            : $this->normalizer->maskEmail($destination);

        $codeLength = max(4, min(8, (int) config('notifications.otp.length', 6)));
        $ttlSeconds = max(60, (int) config('notifications.otp.ttl_seconds', 600));
        $maxAttempts = max(1, (int) config('notifications.otp.max_attempts', 5));
        $cooldownSeconds = max(10, (int) config('notifications.otp.resend_cooldown_seconds', 60));

        // Cryptographically secure OTP generation (CSPRNG).
        $plainOtp = $this->generateSecureOtpCode($codeLength);
        $otpHash = Hash::make($this->hashInput($purpose, $channel, $destinationHash, $plainOtp));

        // Build delivery payload in memory; stored encrypted-at-rest and scrubbed once delivered.
        $expiresMinutes = max(1, (int) ceil($ttlSeconds / 60));
        $outboxPayload = $this->buildOtpDeliveryPayload($channel, $purpose, $plainOtp, $expiresMinutes);
        $emailSubject = $channel === OtpChallenge::CHANNEL_EMAIL
            ? ($purpose === 'email_verification' ? 'Verify your email' : 'Verification Code')
            : null;

        // Clear plaintext variable immediately after hashing and building encrypted payload array.
        $plainOtp = '';

        // 1. Atomic challenge persistence + outbox enqueue inside DB transaction (NO network calls).
        $created = DB::transaction(function () use (
            $user,
            $channel,
            $purpose,
            $destination,
            $destinationHash,
            $destinationMasked,
            $otpHash,
            $maxAttempts,
            $ttlSeconds,
            $cooldownSeconds,
            $ipAddress,
            $userAgent,
            $outboxPayload,
            $emailSubject,
        ): array {
            $lockedUser = User::query()
                ->where('id', $user->id)
                ->lockForUpdate()
                ->first();

            if ($lockedUser === null) {
                throw new OtpException('User account not found.', 'user_not_found', 404);
            }

            if (strtolower(trim((string) $lockedUser->status)) === 'suspended') {
                throw new OtpException(
                    'Your account has been suspended. Contact support.',
                    'account_suspended',
                    403,
                );
            }

            // Enforce resend cooldown against the most recent challenge on this destination/purpose/channel.
            $latest = OtpChallenge::query()
                ->where('destination_hash', $destinationHash)
                ->where('purpose', $purpose)
                ->where('channel', $channel)
                ->orderByDesc('created_at')
                ->lockForUpdate()
                ->first();

            if ($latest !== null && $latest->resend_available_at !== null && $latest->resend_available_at->isFuture()) {
                $retryAfter = max(1, $latest->resend_available_at->getTimestamp() - now()->getTimestamp());

                throw new OtpException(
                    'Please wait before requesting another verification code.',
                    'otp_cooldown',
                    429,
                    $retryAfter,
                );
            }

            // Invalidate any previously active unconsumed challenges for the same scope.
            OtpChallenge::query()
                ->where('destination_hash', $destinationHash)
                ->where('purpose', $purpose)
                ->where('channel', $channel)
                ->whereNull('consumed_at')
                ->whereNull('invalidated_at')
                ->update(['invalidated_at' => now()]);

            $now = now();
            $challenge = OtpChallenge::create([
                'user_id' => $lockedUser->id,
                'purpose' => $purpose,
                'channel' => $channel,
                'destination_hash' => $destinationHash,
                'destination_masked' => $destinationMasked,
                'otp_hash' => $otpHash,
                'attempts' => 0,
                'max_attempts' => $maxAttempts,
                'expires_at' => $now->copy()->addSeconds($ttlSeconds),
                'resend_available_at' => $now->copy()->addSeconds($cooldownSeconds),
                'ip_address' => $ipAddress !== null ? substr($ipAddress, 0, 45) : null,
                'user_agent' => $userAgent !== null ? substr($userAgent, 0, 255) : null,
                'metadata' => ['purpose' => $purpose, 'channel' => $channel],
            ]);

            $enqueued = $this->outboxService->enqueue(
                channel: $channel,
                eventType: 'otp_' . $purpose,
                recipient: $destination,
                payload: $outboxPayload,
                idempotencyKey: 'otp:' . $challenge->id,
                user: $lockedUser,
                subject: $emailSubject,
                isSensitive: true,
                relatedEntityType: 'otp_challenge',
                relatedEntityId: $challenge->id,
                maxAttempts: 2,
                metadata: ['purpose' => $purpose],
            );

            return [
                'challenge' => $challenge,
                'outbox' => $enqueued['outbox'],
            ];
        });

        // 2. Dispatch outside database transaction; delivery failure never exposes OTP or crashes flow.
        $dispatched = $this->outboxService->dispatchSafely($created['outbox']->id);

        return [
            'channel' => $channel,
            'purpose' => $purpose,
            'destination_masked' => $destinationMasked,
            'expires_in_seconds' => $ttlSeconds,
            'resend_cooldown_seconds' => $cooldownSeconds,
            'delivery_status' => $dispatched?->status ?? NotificationOutbox::STATUS_PENDING,
        ];
    }

    /**
     * Verify a single-use OTP code under row lock.
     * Persists failed attempt increments atomically and returns uniform generic errors
     * to prevent OTP enumeration.
     *
     * @return array{
     *     verified: bool,
     *     purpose: string,
     *     channel: string,
     *     verified_at: string,
     *     account_status: string,
     *     email_verified: bool
     * }
     */
    public function verifyOtp(
        User $user,
        string $channel,
        string $purpose,
        string $code,
    ): array {
        $channel = strtolower(trim($channel));
        $purpose = strtolower(trim($purpose));
        $cleanCode = trim($code);

        $this->assertSupportedChannelAndPurpose($channel, $purpose);

        if (strtolower(trim((string) $user->status)) === 'suspended') {
            throw new OtpException(
                'Your account has been suspended. Contact support.',
                'account_suspended',
                403,
            );
        }

        $destination = $this->resolveUserDestination($user, $channel);
        if ($destination === null || $cleanCode === '') {
            $this->performDummyHashCheck($cleanCode);

            throw new OtpException('Invalid or expired verification code.', 'otp_invalid', 422);
        }

        $destinationHash = $this->hashDestination($channel, $destination);
        $candidateMaterial = $this->hashInput($purpose, $channel, $destinationHash, $cleanCode);

        // Return status from DB::transaction() so failed attempt counters COMMIT even when verification fails.
        $outcome = DB::transaction(function () use ($user, $channel, $purpose, $destinationHash, $candidateMaterial): array {
            $lockedUser = User::query()
                ->where('id', $user->id)
                ->lockForUpdate()
                ->first();

            if ($lockedUser === null) {
                return ['verified' => false, 'reason' => 'user_not_found'];
            }

            if (strtolower(trim((string) $lockedUser->status)) === 'suspended') {
                return ['verified' => false, 'reason' => 'account_suspended'];
            }

            $challenge = OtpChallenge::query()
                ->where('user_id', $lockedUser->id)
                ->where('destination_hash', $destinationHash)
                ->where('purpose', $purpose)
                ->where('channel', $channel)
                ->whereNull('consumed_at')
                ->whereNull('invalidated_at')
                ->orderByDesc('created_at')
                ->lockForUpdate()
                ->first();

            if ($challenge === null) {
                // Constant-work dummy hash check to reduce timing oracle differences.
                $this->performDummyHashCheck($candidateMaterial);

                return ['verified' => false, 'reason' => 'otp_invalid'];
            }

            if ($challenge->expires_at === null || $challenge->expires_at->isPast()) {
                $challenge->invalidated_at = now();
                $challenge->save();

                return ['verified' => false, 'reason' => 'otp_invalid'];
            }

            if ((int) $challenge->attempts >= (int) $challenge->max_attempts) {
                $challenge->invalidated_at = now();
                $challenge->save();

                return ['verified' => false, 'reason' => 'otp_invalid'];
            }

            if (! Hash::check($candidateMaterial, (string) $challenge->otp_hash)) {
                $challenge->attempts = (int) $challenge->attempts + 1;
                if ($challenge->attempts >= (int) $challenge->max_attempts) {
                    $challenge->invalidated_at = now();
                }
                $challenge->save();

                return ['verified' => false, 'reason' => 'otp_invalid'];
            }

            // Valid OTP: mark strictly single-use.
            $verifiedAt = now();
            $challenge->consumed_at = $verifiedAt;
            $challenge->save();

            // Apply safe account verification state updates without altering existing auth schema.
            $isVerificationPurpose = in_array($purpose, [
                OtpChallenge::PURPOSE_ACCOUNT_VERIFICATION,
                OtpChallenge::PURPOSE_EMAIL_VERIFICATION,
                OtpChallenge::PURPOSE_PHONE_VERIFICATION,
            ], true);

            if ($isVerificationPurpose) {
                $userDirty = false;

                if (
                    $channel === OtpChallenge::CHANNEL_EMAIL
                    && $lockedUser->email_verified_at === null
                    && in_array($purpose, [
                        OtpChallenge::PURPOSE_ACCOUNT_VERIFICATION,
                        OtpChallenge::PURPOSE_EMAIL_VERIFICATION,
                    ], true)
                ) {
                    $lockedUser->email_verified_at = $verifiedAt;
                    $userDirty = true;
                }

                if ($lockedUser->status === 'Pending Verification') {
                    $lockedUser->status = 'Active';
                    $userDirty = true;
                }

                if ($userDirty) {
                    $lockedUser->save();
                }
            }

            return [
                'verified' => true,
                'verified_at' => $verifiedAt->toIso8601String(),
                'account_status' => (string) $lockedUser->status,
                'email_verified' => $lockedUser->email_verified_at !== null,
            ];
        });

        if (! $outcome['verified']) {
            if ($outcome['reason'] === 'account_suspended') {
                throw new OtpException(
                    'Your account has been suspended. Contact support.',
                    'account_suspended',
                    403,
                );
            }

            // Uniform generic message prevents OTP state enumeration.
            throw new OtpException('Invalid or expired verification code.', 'otp_invalid', 422);
        }

        return [
            'verified' => true,
            'purpose' => $purpose,
            'channel' => $channel,
            'verified_at' => $outcome['verified_at'],
            'account_status' => $outcome['account_status'],
            'email_verified' => $outcome['email_verified'],
        ];
    }

    private function performDummyHashCheck(string $input): void
    {
        self::$dummyHash ??= Hash::make('danmusa-otp-dummy-timing-guard');
        Hash::check($input, self::$dummyHash);
    }

    private function assertSupportedChannelAndPurpose(string $channel, string $purpose): void
    {
        if (! in_array($channel, OtpChallenge::SUPPORTED_CHANNELS, true)) {
            throw new OtpException('Unsupported OTP delivery channel.', 'unsupported_channel', 422);
        }

        if (! in_array($purpose, OtpChallenge::SUPPORTED_PURPOSES, true)) {
            throw new OtpException('Unsupported OTP purpose.', 'unsupported_purpose', 422);
        }
    }

    private function resolveUserDestination(User $user, string $channel): ?string
    {
        if ($channel === OtpChallenge::CHANNEL_SMS) {
            if (! is_string($user->phone) || trim($user->phone) === '') {
                return null;
            }

            return NigerianPhone::normalize($user->phone);
        }

        if (! is_string($user->email) || trim($user->email) === '') {
            return null;
        }

        $email = strtolower(trim($user->email));

        return filter_var($email, FILTER_VALIDATE_EMAIL) ? $email : null;
    }

    private function generateSecureOtpCode(int $length): string
    {
        $max = (10 ** $length) - 1;

        return str_pad((string) random_int(0, $max), $length, '0', STR_PAD_LEFT);
    }

    private function hashDestination(string $channel, string $destination): string
    {
        return hash_hmac('sha256', $channel . '|' . $destination, (string) config('app.key'));
    }

    private function hashInput(string $purpose, string $channel, string $destinationHash, string $code): string
    {
        return hash_hmac(
            'sha256',
            implode('|', [$purpose, $channel, $destinationHash, $code]),
            (string) config('app.key'),
        );
    }

    /**
     * @return array<string, mixed>
     */
    private function buildOtpDeliveryPayload(string $channel, string $purpose, string $plainOtp, int $expiresMinutes): array
    {
        $label = str_replace('_', ' ', $purpose);
        $message = sprintf(
            'Your SWIFTPAY DATA SUB %s code is %s. It expires in %d minutes. Never share this code with anyone.',
            $label,
            $plainOtp,
            $expiresMinutes,
        );

        if ($channel === OtpChallenge::CHANNEL_SMS) {
            return [
                'category' => SmsProviderInterface::CATEGORY_OTP,
                'message' => $message,
            ];
        }

        $htmlBody = BrandedEmailTemplate::render([
            'heading' => $purpose === 'email_verification' ? 'Verify your email' : 'Verification code',
            'preheader' => "Your verification code is {$plainOtp}. Expires in {$expiresMinutes} minutes.",
            'greeting' => 'Hello,',
            'paragraphs' => [
                "Enter the 6-digit code below to complete your {$label}.",
            ],
            'otpCode' => $plainOtp,
            'otpNote' => "Expires in {$expiresMinutes} minutes",
            'footnote' => 'If you did not request this code, ignore this email and secure your account. Never share your OTP with anyone.',
        ]);

        return [
            'text_body' => $message,
            'html_body' => $htmlBody,
        ];
    }
}
