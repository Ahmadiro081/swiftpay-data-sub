<?php

namespace App\Services\Auth;

use App\Models\SecurityEvent;
use App\Models\User;
use App\Services\Security\SecurityEventService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Hash;

class TransactionPinService
{
    public const MAX_FAILED_ATTEMPTS = 5;
    public const LOCKOUT_SECONDS = 900; // 15 minutes

    public function __construct(
        private readonly ?SecurityEventService $securityEventService = null,
    ) {}

    public function hasPin(User $user): bool
    {
        return $user->transaction_pin_hash !== null
            && trim((string) $user->transaction_pin_hash) !== '';
    }

    public function clearFailedAttempts(User $user): void
    {
        Cache::forget($this->attemptsCacheKey($user));
        Cache::forget($this->lockoutCacheKey($user));
    }

    /**
     * Verify the user's 4-digit PIN with 5-attempt / 15-minute lockout.
     * Returns null when valid, or an error JsonResponse when invalid/locked/unset.
     */
    public function verifyForUser(User $user, string $pin): ?JsonResponse
    {
        if (! $this->hasPin($user)) {
            return response()->json([
                'success' => false,
                'message' => 'Set your 4-digit transaction PIN in Security Settings before continuing.',
                'reason' => 'transaction_pin_not_set',
            ], 422);
        }

        $nowTs = now()->getTimestamp();
        $lockedUntil = (int) Cache::get($this->lockoutCacheKey($user), 0);
        if ($lockedUntil > $nowTs) {
            return response()->json([
                'success' => false,
                'message' => 'Too many failed transaction PIN attempts. Please try again after 15 minutes.',
                'reason' => 'transaction_pin_locked',
                'retry_after_seconds' => $lockedUntil - $nowTs,
            ], 429);
        }

        if (! Hash::check($pin, (string) $user->transaction_pin_hash)) {
            $attemptsKey = $this->attemptsCacheKey($user);
            $attempts = (int) Cache::get($attemptsKey, 0) + 1;
            Cache::put($attemptsKey, $attempts, now()->addSeconds(self::LOCKOUT_SECONDS));

            if ($attempts >= self::MAX_FAILED_ATTEMPTS) {
                $newLockedUntil = $nowTs + self::LOCKOUT_SECONDS;
                Cache::put(
                    $this->lockoutCacheKey($user),
                    $newLockedUntil,
                    now()->addSeconds(self::LOCKOUT_SECONDS)
                );

                $this->recordLockoutEvent($user, $attempts);

                return response()->json([
                    'success' => false,
                    'message' => 'Too many failed transaction PIN attempts. PIN verification is locked for 15 minutes.',
                    'reason' => 'transaction_pin_locked',
                    'retry_after_seconds' => self::LOCKOUT_SECONDS,
                ], 429);
            }

            return response()->json([
                'success' => false,
                'message' => 'Incorrect transaction PIN.',
                'reason' => 'invalid_transaction_pin',
                'attempts_remaining' => self::MAX_FAILED_ATTEMPTS - $attempts,
            ], 422);
        }

        $this->clearFailedAttempts($user);

        return null;
    }

    private function attemptsCacheKey(User $user): string
    {
        return "danmusa:pin_attempts:{$user->id}";
    }

    private function lockoutCacheKey(User $user): string
    {
        return "danmusa:pin_lockout:{$user->id}";
    }

    private function recordLockoutEvent(User $user, int $attempts): void
    {
        $service = $this->securityEventService ?? app(SecurityEventService::class);
        $sourceIp = app()->bound('request') ? request()->ip() : null;

        $service->record(
            eventType: SecurityEvent::EVENT_PIN_LOCKOUT,
            severity: SecurityEvent::SEVERITY_WARNING,
            actorUserId: (string) $user->id,
            targetUserId: (string) $user->id,
            sourceIp: $sourceIp,
            metadata: [
                'attempts' => $attempts,
                'lockout_seconds' => self::LOCKOUT_SECONDS,
            ],
            dedupeKey: "pin_lockout:{$user->id}",
            dedupeTtlSeconds: self::LOCKOUT_SECONDS,
        );
    }
}
