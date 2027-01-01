<?php

namespace App\Services\Operations;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;

class OperationalLockManager
{
    public const LOCK_PREFIX = 'danmusa:ops:lock:';
    public const STATE_PREFIX = 'danmusa:ops:last_run:';

    /**
     * Execute a background operation under an atomic non-overlapping lock.
     *
     * @template T
     *
     * @param  callable(): T  $callback
     * @return array{acquired: bool, lock_name: string, result: ?T}
     */
    public function runWithLock(string $name, int $ttlSeconds, callable $callback): array
    {
        $ttlSeconds = max(10, $ttlSeconds);
        $lockKey = self::LOCK_PREFIX . $name;
        $store = config('operations.locks.store');
        $cache = is_string($store) && trim($store) !== '' ? Cache::store($store) : Cache::store();
        $lock = $cache->lock($lockKey, $ttlSeconds);

        if (! $lock->get()) {
            Log::info('Skipped overlapping background operational job.', [
                'operation' => $name,
            ]);

            return [
                'acquired' => false,
                'lock_name' => $name,
                'result' => null,
            ];
        }

        try {
            $result = $callback();

            return [
                'acquired' => true,
                'lock_name' => $name,
                'result' => $result,
            ];
        } finally {
            $lock->release();
        }
    }

    /**
     * Persist sanitized last-run metrics for operational monitoring (never stores PII or secrets).
     *
     * @param  array<string, mixed>  $summary
     */
    public function recordLastRun(string $name, array $summary): void
    {
        $store = config('operations.locks.store');
        $cache = is_string($store) && trim($store) !== '' ? Cache::store($store) : Cache::store();

        $cache->put(
            self::STATE_PREFIX . $name,
            array_merge($summary, ['recorded_at' => now()->toIso8601String()]),
            now()->addDays(7),
        );
    }

    /**
     * @return array<string, mixed>|null
     */
    public function getLastRun(string $name): ?array
    {
        $store = config('operations.locks.store');
        $cache = is_string($store) && trim($store) !== '' ? Cache::store($store) : Cache::store();
        $value = $cache->get(self::STATE_PREFIX . $name);

        return is_array($value) ? $value : null;
    }
}
