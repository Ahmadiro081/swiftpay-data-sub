<?php

namespace App\Services\Security;

use App\Models\IpBlock;
use Carbon\CarbonInterface;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use InvalidArgumentException;
use Throwable;

class IpBlockService
{
    private const CACHE_TTL_SECONDS = 30;
    private const MAX_TEMPORARY_MINUTES = 43200; // 30 days

    public function __construct(
        private readonly SecurityEventService $securityEventService,
    ) {}

    /**
     * Validate and normalize a single IPv4 or IPv6 address.
     * Rejects subnets/CIDR notation and malformed addresses.
     */
    public function normalizeIp(string $ip): string
    {
        $trimmed = trim($ip);
        if ($trimmed === '' || str_contains($trimmed, '/') || filter_var($trimmed, FILTER_VALIDATE_IP) === false) {
            throw new InvalidArgumentException('Invalid IPv4 or IPv6 address.');
        }

        $packed = @inet_pton($trimmed);
        if ($packed === false) {
            throw new InvalidArgumentException('Invalid IPv4 or IPv6 address.');
        }

        $normalized = @inet_ntop($packed);
        if ($normalized === false) {
            throw new InvalidArgumentException('Invalid IPv4 or IPv6 address.');
        }

        return strtolower($normalized);
    }

    public function isValidIp(string $ip): bool
    {
        try {
            $this->normalizeIp($ip);

            return true;
        } catch (InvalidArgumentException) {
            return false;
        }
    }

    public function blockTemporary(
        string $ip,
        int $durationMinutes,
        string $reason,
        ?string $actorUserId = null,
    ): IpBlock {
        if ($durationMinutes < 1 || $durationMinutes > self::MAX_TEMPORARY_MINUTES) {
            throw new InvalidArgumentException('Temporary block duration must be between 1 and 43200 minutes.');
        }

        return $this->createBlock(
            ip: $ip,
            blockType: IpBlock::TYPE_TEMPORARY,
            reason: $reason,
            expiresAt: now()->addMinutes($durationMinutes),
            actorUserId: $actorUserId,
        );
    }

    public function blockPermanent(
        string $ip,
        string $reason,
        ?string $actorUserId = null,
    ): IpBlock {
        return $this->createBlock(
            ip: $ip,
            blockType: IpBlock::TYPE_PERMANENT,
            reason: $reason,
            expiresAt: null,
            actorUserId: $actorUserId,
        );
    }

    /**
     * Check whether an IP address currently has an active, unexpired block.
     * Never throws or interrupts normal operations if monitoring storage/cache fails.
     */
    public function isBlocked(string $ip): bool
    {
        try {
            $normalizedIp = $this->normalizeIp($ip);
        } catch (InvalidArgumentException) {
            return false;
        }

        try {
            if (! Schema::hasTable('ip_blocks')) {
                return false;
            }

            $cacheKey = $this->cacheKey($normalizedIp);
            $cached = Cache::get($cacheKey);

            if (is_array($cached) && array_key_exists('blocked', $cached)) {
                if ($cached['blocked'] === false) {
                    return false;
                }

                $expiresAtTs = $cached['expires_at'] ?? null;
                if ($expiresAtTs === null || (int) $expiresAtTs > now()->getTimestamp()) {
                    return true;
                }

                // Cached temporary block has expired; clear stale entry immediately.
                Cache::forget($cacheKey);
            }

            $activeBlock = IpBlock::query()
                ->active()
                ->where('ip_address', $normalizedIp)
                ->select(['id', 'expires_at'])
                ->first();

            if ($activeBlock === null) {
                Cache::put($cacheKey, ['blocked' => false], self::CACHE_TTL_SECONDS);

                return false;
            }

            $expiresAtTs = $activeBlock->expires_at?->getTimestamp();
            $ttl = $expiresAtTs !== null
                ? max(1, min(self::CACHE_TTL_SECONDS, $expiresAtTs - now()->getTimestamp()))
                : self::CACHE_TTL_SECONDS;

            Cache::put($cacheKey, [
                'blocked' => true,
                'expires_at' => $expiresAtTs,
            ], $ttl);

            return true;
        } catch (Throwable $e) {
            Log::warning('IP block status check failed without interrupting request.', [
                'error' => substr($e->getMessage(), 0, 200),
            ]);

            return false;
        }
    }

    /**
     * Manually unblock all active block records for a normalized IP address.
     */
    public function unblockIp(string $ip, ?string $actorUserId = null): int
    {
        $normalizedIp = $this->normalizeIp($ip);

        $affected = IpBlock::query()
            ->active()
            ->where('ip_address', $normalizedIp)
            ->update([
                'unblocked_at' => now(),
                'unblocked_by_user_id' => $actorUserId,
                'updated_at' => now(),
            ]);

        $this->invalidateCache($normalizedIp);

        return $affected;
    }

    /**
     * Manually unblock a specific block record by its UUID.
     */
    public function unblockById(string $blockId, ?string $actorUserId = null): bool
    {
        $block = IpBlock::query()
            ->active()
            ->where('id', $blockId)
            ->first();

        if ($block === null) {
            return false;
        }

        $block->update([
            'unblocked_at' => now(),
            'unblocked_by_user_id' => $actorUserId,
        ]);

        $this->invalidateCache($block->ip_address);

        return true;
    }

    public function invalidateCache(string $normalizedIp): void
    {
        try {
            Cache::forget($this->cacheKey($normalizedIp));
        } catch (Throwable) {
            // Cache failure must not break callers.
        }
    }

    private function createBlock(
        string $ip,
        string $blockType,
        string $reason,
        ?CarbonInterface $expiresAt,
        ?string $actorUserId,
    ): IpBlock {
        $normalizedIp = $this->normalizeIp($ip);
        $cleanReason = trim($reason);
        if ($cleanReason === '') {
            throw new InvalidArgumentException('A block reason is required.');
        }

        $maskedIp = $this->securityEventService->maskIp($normalizedIp) ?? 'unknown';
        $lockKey = 'danmusa:ip_block_lock:' . hash('sha256', $normalizedIp);

        $createCallback = function () use ($normalizedIp, $maskedIp, $blockType, $cleanReason, $expiresAt, $actorUserId): IpBlock {
            return DB::transaction(function () use ($normalizedIp, $maskedIp, $blockType, $cleanReason, $expiresAt, $actorUserId): IpBlock {
                $alreadyActive = IpBlock::query()
                    ->active()
                    ->where('ip_address', $normalizedIp)
                    ->lockForUpdate()
                    ->exists();

                if ($alreadyActive) {
                    throw new InvalidArgumentException('An active block already exists for this IP address.');
                }

                return IpBlock::create([
                    'ip_address' => $normalizedIp,
                    'ip_masked' => $maskedIp,
                    'block_type' => $blockType,
                    'reason' => mb_substr($cleanReason, 0, 255),
                    'blocked_by_user_id' => $actorUserId,
                    'expires_at' => $expiresAt,
                ]);
            });
        };

        $block = Cache::lock($lockKey, 5)->block(3, $createCallback);
        $this->invalidateCache($normalizedIp);

        return $block;
    }

    private function cacheKey(string $normalizedIp): string
    {
        return 'danmusa:ip_block:status:' . hash('sha256', $normalizedIp);
    }
}
