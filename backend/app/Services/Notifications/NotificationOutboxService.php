<?php

namespace App\Services\Notifications;

use App\Contracts\Integrations\EmailNotificationProviderInterface;
use App\Contracts\Integrations\SmsProviderInterface;
use App\Exceptions\NotificationProviderException;
use App\Services\Notifications\Email\BrandedEmailTemplate;
use App\Models\NotificationOutbox;
use App\Models\OtpChallenge;
use App\Models\User;
use App\Support\NigerianPhone;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use InvalidArgumentException;
use Throwable;

class NotificationOutboxService
{
    public function __construct(
        private readonly SmsProviderInterface $smsProvider,
        private readonly EmailNotificationProviderInterface $emailProvider,
        private readonly NotificationResponseNormalizer $normalizer,
    ) {}

    /**
     * Enqueue a notification into the durable outbox with idempotency protection.
     * Never sends external messages during database transactions.
     *
     * @param  array<string, mixed>  $payload
     * @param  array<string, mixed>  $metadata
     * @return array{outbox: NotificationOutbox, created: bool}
     */
    public function enqueue(
        string $channel,
        string $eventType,
        string $recipient,
        array $payload,
        string $idempotencyKey,
        ?User $user = null,
        ?string $subject = null,
        bool $isSensitive = false,
        ?string $relatedEntityType = null,
        ?string $relatedEntityId = null,
        ?int $maxAttempts = null,
        array $metadata = [],
    ): array {
        $channel = strtolower(trim($channel));
        if (! in_array($channel, NotificationOutbox::SUPPORTED_CHANNELS, true)) {
            throw new InvalidArgumentException("Unsupported notification channel [{$channel}].");
        }

        $idempotencyKey = trim($idempotencyKey);
        if ($idempotencyKey === '' || strlen($idempotencyKey) > 128) {
            throw new InvalidArgumentException('Notification idempotency key must be between 1 and 128 characters.');
        }

        $eventType = trim($eventType);
        if ($eventType === '') {
            throw new InvalidArgumentException('Notification event type is required.');
        }

        $normalizedRecipient = $this->normalizeRecipient($channel, $recipient);
        $maskedRecipient = $channel === NotificationOutbox::CHANNEL_SMS
            ? $this->normalizer->maskPhone($normalizedRecipient)
            : $this->normalizer->maskEmail($normalizedRecipient);

        $existing = NotificationOutbox::query()
            ->where('idempotency_key', $idempotencyKey)
            ->first();

        if ($existing !== null) {
            return ['outbox' => $existing, 'created' => false];
        }

        $configuredMaxAttempts = max(1, min(10, (int) ($maxAttempts ?? config('notifications.outbox.max_attempts', 3))));
        $sanitizedMeta = $this->normalizer->sanitizeMetadata($metadata);

        try {
            $outbox = NotificationOutbox::create([
                'reference' => $this->generateUniqueReference(),
                'idempotency_key' => $idempotencyKey,
                'user_id' => $user?->id,
                'channel' => $channel,
                'event_type' => substr($eventType, 0, 64),
                'recipient' => $normalizedRecipient,
                'recipient_masked' => $maskedRecipient,
                'subject' => $subject !== null ? substr(trim($subject), 0, 255) : null,
                'payload' => $payload,
                'is_sensitive' => $isSensitive,
                'status' => NotificationOutbox::STATUS_PENDING,
                'attempts' => 0,
                'max_attempts' => $configuredMaxAttempts,
                'next_attempt_at' => now(),
                'related_entity_type' => $relatedEntityType !== null ? substr(trim($relatedEntityType), 0, 64) : null,
                'related_entity_id' => $relatedEntityId !== null ? substr(trim($relatedEntityId), 0, 64) : null,
                'metadata' => $sanitizedMeta,
            ]);

            return ['outbox' => $outbox, 'created' => true];
        } catch (QueryException $e) {
            // Handle concurrent duplicate enqueue race on unique idempotency_key gracefully.
            $existingAfterRace = NotificationOutbox::query()
                ->where('idempotency_key', $idempotencyKey)
                ->first();

            if ($existingAfterRace !== null) {
                return ['outbox' => $existingAfterRace, 'created' => false];
            }

            throw $e;
        }
    }

    /**
     * Dispatch a single outbox notification strictly OUTSIDE database transactions.
     * Safe against duplicate delivery, concurrent workers, and provider failures.
     */
    public function dispatch(string $idOrReference, bool $forceNow = false): NotificationOutbox
    {
        // Step 1: Atomically claim record for processing inside a short DB transaction.
        $claim = DB::transaction(function () use ($idOrReference, $forceNow): array {
            $record = NotificationOutbox::query()
                ->where('id', $idOrReference)
                ->orWhere('reference', $idOrReference)
                ->lockForUpdate()
                ->firstOrFail();

            if ($record->isTerminal() || $record->status === NotificationOutbox::STATUS_PROCESSING) {
                return ['claimed' => false, 'record' => $record];
            }

            if (
                ! $forceNow
                && $record->status === NotificationOutbox::STATUS_RETRYABLE
                && $record->next_attempt_at !== null
                && $record->next_attempt_at->isFuture()
            ) {
                return ['claimed' => false, 'record' => $record];
            }

            if ($record->related_entity_type === 'otp_challenge' && $record->related_entity_id !== null) {
                $challenge = OtpChallenge::query()->find($record->related_entity_id);
                if (
                    $challenge === null
                    || $challenge->consumed_at !== null
                    || $challenge->invalidated_at !== null
                    || ($challenge->expires_at !== null && $challenge->expires_at->isPast())
                ) {
                    $record->status = NotificationOutbox::STATUS_FAILED;
                    $record->failed_at = now();
                    $record->next_attempt_at = null;
                    $record->last_error_code = 'otp_challenge_inactive';
                    $record->last_error_message = 'OTP challenge is already consumed, invalidated, or expired.';
                    $record->payload = null;
                    $record->save();

                    return ['claimed' => false, 'record' => $record];
                }
            }

            $payload = $record->payload;
            $recipient = (string) $record->recipient;

            if (! is_array($payload) || $recipient === '') {
                $record->status = NotificationOutbox::STATUS_FAILED;
                $record->failed_at = now();
                $record->next_attempt_at = null;
                $record->last_error_code = 'payload_unavailable';
                $record->last_error_message = 'Notification payload is missing or already scrubbed.';
                $record->save();

                return ['claimed' => false, 'record' => $record];
            }

            $record->status = NotificationOutbox::STATUS_PROCESSING;
            $record->attempts = (int) $record->attempts + 1;
            $record->dispatched_at = now();
            $record->save();

            return [
                'claimed' => true,
                'record' => $record,
                'snapshot' => [
                    'id' => $record->id,
                    'reference' => $record->reference,
                    'channel' => $record->channel,
                    'event_type' => $record->event_type,
                    'recipient' => $recipient,
                    'subject' => $record->subject,
                    'payload' => $payload,
                    'is_sensitive' => (bool) $record->is_sensitive,
                    'attempt' => (int) $record->attempts,
                ],
            ];
        });

        if (! $claim['claimed']) {
            return $claim['record'];
        }

        $snapshot = $claim['snapshot'];

        // Step 2: Execute external provider call strictly OUTSIDE any database transaction.
        $deliveryResult = $this->executeProviderCall($snapshot);

        // Step 3: Persist final or retryable outcome atomically inside a short DB transaction.
        return DB::transaction(function () use ($snapshot, $deliveryResult): NotificationOutbox {
            $record = NotificationOutbox::query()
                ->where('id', $snapshot['id'])
                ->lockForUpdate()
                ->firstOrFail();

            $record->provider_name = $deliveryResult['provider_name'];

            if ($deliveryResult['outcome'] === SmsProviderInterface::OUTCOME_SENT) {
                $record->status = NotificationOutbox::STATUS_SENT;
                $record->provider_message_id = $deliveryResult['provider_message_id'];
                $record->sent_at = now();
                $record->failed_at = null;
                $record->next_attempt_at = null;
                $record->last_error_code = null;
                $record->last_error_message = null;

                // Scrub encrypted payload for sensitive messages (e.g. OTPs) immediately upon completion.
                if ($record->is_sensitive) {
                    $record->payload = null;
                }

                $record->save();

                return $record;
            }

            $canRetry = $deliveryResult['outcome'] === SmsProviderInterface::OUTCOME_RETRYABLE
                && (int) $record->attempts < (int) $record->max_attempts;

            $record->last_error_code = $deliveryResult['error_code'];
            $record->last_error_message = $deliveryResult['error_message'];

            if ($canRetry) {
                $record->status = NotificationOutbox::STATUS_RETRYABLE;
                $record->next_attempt_at = now()->addSeconds($this->retryBackoffSeconds((int) $record->attempts));
            } else {
                $record->status = NotificationOutbox::STATUS_FAILED;
                $record->failed_at = now();
                $record->next_attempt_at = null;

                if ($record->is_sensitive) {
                    $record->payload = null;
                }
            }

            $record->save();

            return $record;
        });
    }

    /**
     * Dispatch a notification without propagating any exception to callers.
     * Guarantees notification delivery failures can never interfere with financial workflows.
     */
    public function dispatchSafely(string $idOrReference, bool $forceNow = false): ?NotificationOutbox
    {
        try {
            return $this->dispatch($idOrReference, $forceNow);
        } catch (Throwable $e) {
            Log::warning('Notification outbox dispatch failed safely.', [
                'target' => $idOrReference,
                'exception' => $e::class,
            ]);

            return NotificationOutbox::query()
                ->where('id', $idOrReference)
                ->orWhere('reference', $idOrReference)
                ->first();
        }
    }

    /**
     * Process due pending and retryable outbox notifications in batch (for background worker/scheduler).
     *
     * @return array{processed: int, sent: int, retryable: int, failed: int}
     */
    public function dispatchDue(int $limit = 50): array
    {
        $limit = max(1, min(500, $limit));

        $dueIds = NotificationOutbox::query()
            ->whereIn('status', [
                NotificationOutbox::STATUS_PENDING,
                NotificationOutbox::STATUS_RETRYABLE,
            ])
            ->where(function ($query): void {
                $query->whereNull('next_attempt_at')
                    ->orWhere('next_attempt_at', '<=', now());
            })
            ->orderBy('created_at')
            ->limit($limit)
            ->pluck('id');

        $summary = [
            'processed' => 0,
            'sent' => 0,
            'retryable' => 0,
            'failed' => 0,
        ];

        foreach ($dueIds as $id) {
            $updated = $this->dispatchSafely((string) $id);
            if ($updated === null) {
                continue;
            }

            $summary['processed']++;
            if ($updated->status === NotificationOutbox::STATUS_SENT) {
                $summary['sent']++;
            } elseif ($updated->status === NotificationOutbox::STATUS_RETRYABLE) {
                $summary['retryable']++;
            } elseif ($updated->status === NotificationOutbox::STATUS_FAILED) {
                $summary['failed']++;
            }
        }

        return $summary;
    }

    /**
     * Enqueue a privacy-safe wallet deposit notification (no gateway secrets or raw payloads).
     *
     * @return array{outbox: NotificationOutbox, created: bool}
     */
    public function enqueueWalletDepositNotification(
        User $user,
        string $depositReference,
        int $amountKobo,
        string $channel = NotificationOutbox::CHANNEL_EMAIL,
        ?int $balanceAfterKobo = null,
    ): array {
        $recipient = $this->resolveUserRecipient($user, $channel);
        $amountNgn = number_format($amountKobo / 100, 2);
        $safeRef = substr(trim($depositReference), 0, 64);
        $frontendOrigin = BrandedEmailTemplate::frontendOrigin();

        $subject = "Your wallet was credited ₦{$amountNgn}";
        $text = sprintf(
            'Hello %s, your wallet was credited with ₦%s (Ref: %s).',
            $user->full_name,
            $amountNgn,
            $safeRef,
        );

        $details = [
            ['label' => 'Service', 'value' => 'Wallet Funding'],
            ['label' => 'Amount', 'value' => "₦{$amountNgn}"],
            ['label' => 'Status', 'value' => 'Credited'],
            ['label' => 'Reference', 'value' => $safeRef],
            ['label' => 'Date / Time', 'value' => now()->format('d M Y, H:i')],
        ];
        if ($balanceAfterKobo !== null) {
            $details[] = ['label' => 'Balance After', 'value' => '₦' . number_format($balanceAfterKobo / 100, 2)];
        }

        $htmlBody = $channel === NotificationOutbox::CHANNEL_EMAIL
            ? BrandedEmailTemplate::render([
                'heading' => "Wallet credited ₦{$amountNgn}",
                'preheader' => "Your wallet was credited ₦{$amountNgn} (Ref: {$safeRef}).",
                'greeting' => 'Hello ' . ($user->full_name ?: 'Customer') . ',',
                'paragraphs' => [
                    "Your wallet deposit of ₦{$amountNgn} has been credited.",
                ],
                'details' => $details,
                'ctaLabel' => 'Fund Wallet',
                'ctaUrl' => "{$frontendOrigin}/dashboard/wallet",
            ])
            : null;

        $payload = $channel === NotificationOutbox::CHANNEL_SMS
            ? ['category' => SmsProviderInterface::CATEGORY_TRANSACTIONAL, 'message' => $text]
            : ['text_body' => $text, 'html_body' => $htmlBody];

        return $this->enqueue(
            channel: $channel,
            eventType: 'wallet_deposit_credited',
            recipient: $recipient,
            payload: $payload,
            idempotencyKey: sprintf('ntf:%s:deposit_credited:%s', $channel, $safeRef),
            user: $user,
            subject: $channel === NotificationOutbox::CHANNEL_EMAIL ? $subject : null,
            isSensitive: false,
            relatedEntityType: 'deposit',
            relatedEntityId: $safeRef,
            metadata: ['reference' => $safeRef],
        );
    }

    /**
     * Enqueue a privacy-safe transaction receipt notification.
     * Deliberately omits sensitive PINs, tokens, or raw provider details.
     *
     * @return array{outbox: NotificationOutbox, created: bool}
     */
    public function enqueueTransactionNotification(
        User $user,
        string $orderReference,
        string $serviceLabel,
        int $totalChargedKobo,
        string $status,
        string $channel = NotificationOutbox::CHANNEL_EMAIL,
        ?string $recipient = null,
        ?int $balanceAfterKobo = null,
        ?string $planDetail = null,
    ): array {
        $resolvedRecipient = $this->resolveUserRecipient($user, $channel);
        $amountNgn = number_format($totalChargedKobo / 100, 2);
        $safeRef = substr(trim($orderReference), 0, 64);
        $safeService = substr(trim($serviceLabel), 0, 64);
        $safeStatus = substr(trim($status), 0, 32);
        $safeTargetRecipient = $recipient !== null && trim($recipient) !== '' ? substr(trim($recipient), 0, 80) : null;
        $safePlan = $planDetail !== null && trim($planDetail) !== '' ? substr(trim($planDetail), 0, 80) : null;
        $frontendOrigin = BrandedEmailTemplate::frontendOrigin();

        $serviceDisplay = $safePlan !== null ? "{$safeService} ({$safePlan})" : $safeService;
        $subject = $safeTargetRecipient !== null
            ? sprintf('%s %s: %s (₦%s)', $safeService, strtolower($safeStatus), $safeTargetRecipient, $amountNgn)
            : sprintf('%s %s: ₦%s', $safeService, strtolower($safeStatus), $amountNgn);
        $text = sprintf(
            'Hello %s, your %s transaction (Ref: %s) for ₦%s is %s. Sign in to the SwiftPay app to view full receipt details.',
            $user->full_name,
            $serviceDisplay,
            $safeRef,
            $amountNgn,
            $safeStatus,
        );

        $details = [
            ['label' => 'Service', 'value' => $serviceDisplay],
        ];
        if ($safeTargetRecipient !== null) {
            $details[] = ['label' => 'Recipient', 'value' => $safeTargetRecipient];
        }
        $details[] = ['label' => 'Amount', 'value' => "₦{$amountNgn}"];
        $details[] = ['label' => 'Status', 'value' => $safeStatus];
        $details[] = ['label' => 'Reference', 'value' => $safeRef];
        $details[] = ['label' => 'Date / Time', 'value' => now()->format('d M Y, H:i')];
        if ($balanceAfterKobo !== null) {
            $details[] = ['label' => 'Balance After', 'value' => '₦' . number_format($balanceAfterKobo / 100, 2)];
        }

        $htmlBody = $channel === NotificationOutbox::CHANNEL_EMAIL
            ? BrandedEmailTemplate::render([
                'heading' => "{$safeService} {$safeStatus}",
                'preheader' => "{$serviceDisplay} {$safeStatus}: ₦{$amountNgn} (Ref: {$safeRef}).",
                'greeting' => 'Hello ' . ($user->full_name ?: 'Customer') . ',',
                'paragraphs' => [
                    "Here are the details for your {$serviceDisplay} transaction.",
                ],
                'details' => $details,
                'ctaLabel' => 'View Transaction',
                'ctaUrl' => "{$frontendOrigin}/dashboard/transactions",
            ])
            : null;

        $payload = $channel === NotificationOutbox::CHANNEL_SMS
            ? ['category' => SmsProviderInterface::CATEGORY_TRANSACTIONAL, 'message' => $text]
            : ['text_body' => $text, 'html_body' => $htmlBody];

        return $this->enqueue(
            channel: $channel,
            eventType: 'transaction_status_update',
            recipient: $resolvedRecipient,
            payload: $payload,
            idempotencyKey: sprintf('ntf:%s:tx:%s:%s', $channel, $safeRef, strtolower($safeStatus)),
            user: $user,
            subject: $channel === NotificationOutbox::CHANNEL_EMAIL ? $subject : null,
            isSensitive: false,
            relatedEntityType: 'transaction',
            relatedEntityId: $safeRef,
            metadata: [
                'reference' => $safeRef,
                'service' => $safeService,
                'status' => $safeStatus,
            ],
        );
    }

    /**
     * Enqueue a security alert notification.
     *
     * @return array{outbox: NotificationOutbox, created: bool}
     */
    public function enqueueSecurityAlert(
        User $user,
        string $alertType,
        string $summary,
        string $idempotencyKey,
        string $channel = NotificationOutbox::CHANNEL_EMAIL,
    ): array {
        $recipient = $this->resolveUserRecipient($user, $channel);
        $safeAlert = substr(trim($alertType), 0, 64);
        $safeSummary = $this->normalizer->sanitizeErrorMessage($summary, 'Security activity detected on your account.');

        $subject = 'Security alert on your account';
        $text = sprintf(
            'Hello %s, %s If you did not authorize this activity, ignore no warnings and secure your account immediately.',
            $user->full_name,
            $safeSummary,
        );

        $htmlBody = $channel === NotificationOutbox::CHANNEL_EMAIL
            ? BrandedEmailTemplate::render([
                'heading' => 'Security alert',
                'preheader' => $safeSummary,
                'greeting' => 'Hello ' . ($user->full_name ?: 'Customer') . ',',
                'paragraphs' => [$safeSummary],
                'footnote' => 'If you did not perform this action, secure your account immediately by changing your password and transaction PIN.',
            ])
            : null;

        $payload = $channel === NotificationOutbox::CHANNEL_SMS
            ? ['category' => SmsProviderInterface::CATEGORY_TRANSACTIONAL, 'message' => $text]
            : ['text_body' => $text, 'html_body' => $htmlBody];

        return $this->enqueue(
            channel: $channel,
            eventType: 'security_alert',
            recipient: $recipient,
            payload: $payload,
            idempotencyKey: $idempotencyKey,
            user: $user,
            subject: $channel === NotificationOutbox::CHANNEL_EMAIL ? $subject : null,
            isSensitive: false,
            relatedEntityType: 'security',
            relatedEntityId: $safeAlert,
            metadata: ['alert_type' => $safeAlert],
        );
    }

    /**
     * Enqueue and immediately dispatch a branded account-update email (non-blocking on failure).
     */
    public function sendAccountUpdateNotification(
        User $user,
        string $subject,
        string $summary,
        string $eventType = 'account_updated',
    ): void {
        try {
            $recipient = $this->resolveUserRecipient($user, NotificationOutbox::CHANNEL_EMAIL);
            if (trim($recipient) === '') {
                return;
            }

            $text = sprintf(
                "Hello %s,\n\n%s\n\nIf you did not expect this update, please contact SWIFTPAY DATA SUB support immediately.",
                $user->full_name ?: 'Customer',
                trim($summary),
            );

            $htmlBody = BrandedEmailTemplate::render([
                'heading' => trim(str_replace('SWIFTPAY DATA SUB —', '', $subject)) ?: 'Account update',
                'preheader' => trim($summary),
                'greeting' => 'Hello ' . ($user->full_name ?: 'Customer') . ',',
                'paragraphs' => [trim($summary)],
                'footnote' => 'If you did not expect this update, contact support immediately.',
            ]);

            $queued = $this->enqueue(
                channel: NotificationOutbox::CHANNEL_EMAIL,
                eventType: substr(trim($eventType), 0, 64),
                recipient: $recipient,
                payload: ['text_body' => $text, 'html_body' => $htmlBody],
                idempotencyKey: 'acct-upd-' . $user->id . '-' . Str::uuid(),
                user: $user,
                subject: $subject,
                isSensitive: false,
                relatedEntityType: 'user',
                relatedEntityId: (string) $user->id,
                metadata: ['event_type' => $eventType],
            );

            $this->dispatch((string) $queued['outbox']->id, forceNow: true);
        } catch (\Throwable) {
            // Best-effort account notification; never block admin updates.
        }
    }

    /**
     * @param  array<string, mixed>  $snapshot
     * @return array{
     *     outcome: string,
     *     provider_name: string,
     *     provider_message_id: ?string,
     *     error_code: ?string,
     *     error_message: ?string
     * }
     */
    private function executeProviderCall(array $snapshot): array
    {
        $channel = $snapshot['channel'];
        $providerName = $channel === NotificationOutbox::CHANNEL_SMS
            ? $this->smsProvider->providerName()
            : $this->emailProvider->providerName();

        try {
            $payload = $snapshot['payload'];

            if ($channel === NotificationOutbox::CHANNEL_SMS) {
                $message = (string) ($payload['message'] ?? '');
                $category = (string) ($payload['category'] ?? SmsProviderInterface::CATEGORY_TRANSACTIONAL);
                $options = [
                    'reference' => $snapshot['reference'],
                    'event_type' => $snapshot['event_type'],
                    'sender_id' => config('services.sms.sender_id', 'SWIFTPAY'),
                ];

                $raw = $category === SmsProviderInterface::CATEGORY_OTP
                    ? $this->smsProvider->sendOtp($snapshot['recipient'], $message, $options)
                    : $this->smsProvider->send($snapshot['recipient'], $message, $options);
            } else {
                $subject = (string) ($snapshot['subject'] ?? 'SWIFTPAY DATA SUB Notification');
                $textBody = (string) ($payload['text_body'] ?? '');
                $htmlBody = isset($payload['html_body']) && is_string($payload['html_body']) ? $payload['html_body'] : null;
                $options = [
                    'reference' => $snapshot['reference'],
                    'event_type' => $snapshot['event_type'],
                    'from_address' => config('services.email_notifications.from_address'),
                    'from_name' => config('services.email_notifications.from_name', 'SWIFTPAY DATA SUB'),
                    'reply_to' => config('services.email_notifications.reply_to'),
                ];

                $raw = $this->emailProvider->send($snapshot['recipient'], $subject, $textBody, $htmlBody, $options);
            }

            $normalized = $this->normalizer->normalizeDeliveryResponse($raw);

            return [
                'outcome' => $normalized['outcome'],
                'provider_name' => $providerName,
                'provider_message_id' => $normalized['provider_message_id'],
                'error_code' => $normalized['outcome'] === SmsProviderInterface::OUTCOME_SENT ? null : $normalized['provider_status'],
                'error_message' => $normalized['outcome'] === SmsProviderInterface::OUTCOME_SENT ? null : $normalized['message'],
            ];
        } catch (NotificationProviderException $e) {
            // Never log message bodies, OTPs, or credentials.
            Log::warning('Notification provider rejected or failed delivery.', [
                'reference' => $snapshot['reference'],
                'channel' => $channel,
                'event_type' => $snapshot['event_type'],
                'provider' => $providerName,
                'attempt' => $snapshot['attempt'],
                'retryable' => $e->isRetryable,
                'error_code' => $e->errorCode,
                'http_status' => $e->httpStatus,
            ]);

            return [
                'outcome' => $e->isRetryable
                    ? SmsProviderInterface::OUTCOME_RETRYABLE
                    : SmsProviderInterface::OUTCOME_FAILED,
                'provider_name' => $providerName,
                'provider_message_id' => $e->providerMessageId,
                'error_code' => substr($e->errorCode, 0, 64),
                'error_message' => $this->normalizer->sanitizeErrorMessage($e->getMessage()),
            ];
        } catch (Throwable $e) {
            Log::error('Unexpected error during notification provider dispatch.', [
                'reference' => $snapshot['reference'],
                'channel' => $channel,
                'event_type' => $snapshot['event_type'],
                'provider' => $providerName,
                'attempt' => $snapshot['attempt'],
                'exception' => $e::class,
            ]);

            return [
                'outcome' => SmsProviderInterface::OUTCOME_RETRYABLE,
                'provider_name' => $providerName,
                'provider_message_id' => null,
                'error_code' => 'unexpected_provider_error',
                'error_message' => 'Temporary notification provider error.',
            ];
        }
    }

    private function normalizeRecipient(string $channel, string $recipient): string
    {
        $recipient = trim($recipient);

        if ($channel === NotificationOutbox::CHANNEL_SMS) {
            $normalizedPhone = NigerianPhone::normalize($recipient);
            if ($normalizedPhone === null) {
                throw new InvalidArgumentException('Invalid Nigerian phone number for SMS notification.');
            }

            return $normalizedPhone;
        }

        $normalizedEmail = strtolower($recipient);
        if (! filter_var($normalizedEmail, FILTER_VALIDATE_EMAIL)) {
            throw new InvalidArgumentException('Invalid email address for email notification.');
        }

        return $normalizedEmail;
    }

    private function resolveUserRecipient(User $user, string $channel): string
    {
        if ($channel === NotificationOutbox::CHANNEL_SMS) {
            if (! is_string($user->phone) || trim($user->phone) === '') {
                throw new InvalidArgumentException('User does not have a phone number configured.');
            }

            return $user->phone;
        }

        if (! is_string($user->email) || trim($user->email) === '') {
            throw new InvalidArgumentException('User does not have an email address configured.');
        }

        return $user->email;
    }

    private function retryBackoffSeconds(int $attempt): int
    {
        $schedule = config('notifications.outbox.retry_backoff_seconds', [30, 120, 300]);
        if (! is_array($schedule) || $schedule === []) {
            return 60;
        }

        $index = max(0, min($attempt - 1, count($schedule) - 1));

        return max(5, (int) ($schedule[$index] ?? 60));
    }

    private function generateUniqueReference(): string
    {
        $dateStamp = now()->format('Ymd');

        do {
            $candidate = sprintf('SWP-NTF-%s-%s', $dateStamp, strtoupper(Str::random(10)));
        } while (DB::table('notification_outbox')->where('reference', $candidate)->exists());

        return $candidate;
    }
}
