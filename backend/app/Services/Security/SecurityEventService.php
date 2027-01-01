<?php

namespace App\Services\Security;

use App\Models\SecurityEvent;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Throwable;

class SecurityEventService
{
    private const MAX_METADATA_DEPTH = 3;
    private const MAX_METADATA_ITEMS = 25;
    private const MAX_STRING_LENGTH = 255;

    /**
     * Sensitive or PII-bearing keys that must never be persisted in security event metadata.
     *
     * @var list<string>
     */
    private const BLOCKED_KEY_FRAGMENTS = [
        'password',
        'pin',
        'otp',
        'token',
        'secret',
        'api_key',
        'apikey',
        'authorization',
        'signature',
        'credential',
        'card',
        'cvv',
        'bvn',
        'nin',
        'passphrase',
        'private_key',
        'email',
        'phone',
        'full_name',
        'address',
    ];

    /**
     * Persist a sanitized security event without ever interrupting the caller if storage fails.
     *
     * @param  array<string, mixed>  $metadata
     */
    public function record(
        string $eventType,
        string $severity = SecurityEvent::SEVERITY_INFO,
        ?string $actorUserId = null,
        ?string $targetUserId = null,
        ?string $sourceIp = null,
        array $metadata = [],
        ?string $dedupeKey = null,
        int $dedupeTtlSeconds = 60,
    ): ?SecurityEvent {
        try {
            $normalizedType = trim($eventType);
            if ($normalizedType === '') {
                return null;
            }

            $normalizedSeverity = in_array($severity, SecurityEvent::SEVERITIES, true)
                ? $severity
                : SecurityEvent::SEVERITY_INFO;

            if ($dedupeKey !== null && trim($dedupeKey) !== '' && $dedupeTtlSeconds > 0) {
                $cacheKey = 'danmusa:sec_event:' . hash('sha256', trim($dedupeKey));
                if (! Cache::add($cacheKey, 1, $dedupeTtlSeconds)) {
                    return null;
                }
            }

            $maskedIp = $this->maskIp($sourceIp);
            $sanitizedMetadata = $this->sanitizeMetadata($metadata);

            return SecurityEvent::create([
                'event_type' => substr($normalizedType, 0, 100),
                'severity' => $normalizedSeverity,
                'actor_user_id' => $actorUserId,
                'target_user_id' => $targetUserId,
                'source_ip' => $maskedIp,
                'metadata' => $sanitizedMetadata === [] ? null : $sanitizedMetadata,
                'created_at' => now(),
            ]);
        } catch (Throwable $e) {
            Log::warning('Security event recording failed without interrupting operation.', [
                'event_type' => $eventType,
                'error' => substr($e->getMessage(), 0, 200),
            ]);

            return null;
        }
    }

    public function maskIp(?string $ip): ?string
    {
        if (! is_string($ip)) {
            return null;
        }

        $trimmed = trim($ip);
        if ($trimmed === '' || filter_var($trimmed, FILTER_VALIDATE_IP) === false) {
            return null;
        }

        if (filter_var($trimmed, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false) {
            $parts = explode('.', $trimmed);
            $parts[3] = 'x';

            return implode('.', $parts);
        }

        // IPv6: preserve the first 3 hextets of the normalized address and mask the remainder.
        $packed = @inet_pton($trimmed);
        if ($packed === false) {
            return null;
        }

        $hex = bin2hex($packed);
        $groups = str_split($hex, 4);

        return implode(':', array_slice($groups, 0, 3)) . ':xxxx::';
    }

    /**
     * @param  array<mixed>  $data
     * @return array<string|int, mixed>
     */
    public function sanitizeMetadata(array $data, int $depth = 0): array
    {
        if ($depth >= self::MAX_METADATA_DEPTH) {
            return [];
        }

        $sanitized = [];
        $count = 0;

        foreach ($data as $key => $value) {
            if ($count >= self::MAX_METADATA_ITEMS) {
                break;
            }

            if (is_string($key) && $this->isBlockedKey($key)) {
                continue;
            }

            if (is_array($value)) {
                $nested = $this->sanitizeMetadata($value, $depth + 1);
                if ($nested !== []) {
                    $sanitized[$key] = $nested;
                    $count++;
                }
                continue;
            }

            if (is_bool($value) || is_int($value) || is_float($value) || $value === null) {
                $sanitized[$key] = $value;
                $count++;
                continue;
            }

            if (is_string($value)) {
                $sanitized[$key] = mb_substr(trim($value), 0, self::MAX_STRING_LENGTH);
                $count++;
            }
        }

        return $sanitized;
    }

    private function isBlockedKey(string $key): bool
    {
        $lower = strtolower(trim($key));
        foreach (self::BLOCKED_KEY_FRAGMENTS as $fragment) {
            if (str_contains($lower, $fragment)) {
                return true;
            }
        }

        return false;
    }
}
