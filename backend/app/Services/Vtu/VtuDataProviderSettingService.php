<?php

namespace App\Services\Vtu;

use App\Models\VtuProduct;
use App\Models\VtuProviderSetting;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Schema;
use InvalidArgumentException;
use Throwable;

class VtuDataProviderSettingService
{
    public const SETTING_KEY = 'active_data_provider';
    public const DATASNAP_LAST_BALANCE_KOBO_KEY = 'datasnap_last_balance_kobo';
    public const DATASNAP_LAST_BALANCE_OBSERVED_AT_KEY = 'datasnap_last_balance_observed_at';
    public const DATASNAP_LAST_BALANCE_SOURCE_KEY = 'datasnap_last_balance_source';
    private const CACHE_KEY = 'danmusa:vtu:active_data_provider';

    /**
     * @var list<string>
     */
    public const ALLOWED_DATA_PROVIDERS = [
        VtuProduct::PROVIDER_DATASNAP,
        VtuProduct::PROVIDER_AMIGO,
    ];

    /**
     * Resolve the active DATA provider from the persistent database setting,
     * safely falling back to DataSnap if the setting or table is unavailable.
     */
    public function getActiveDataProvider(): string
    {
        $cached = Cache::get(self::CACHE_KEY);
        if (is_string($cached) && in_array($cached, self::ALLOWED_DATA_PROVIDERS, true)) {
            return $cached;
        }

        $fallback = $this->resolveDefaultFallback();

        try {
            if (! Schema::hasTable('vtu_provider_settings')) {
                return $fallback;
            }

            $raw = VtuProviderSetting::query()
                ->where('key', self::SETTING_KEY)
                ->value('value');

            $normalized = is_string($raw) ? strtolower(trim($raw)) : '';
            if (in_array($normalized, self::ALLOWED_DATA_PROVIDERS, true)) {
                Cache::put(self::CACHE_KEY, $normalized, now()->addSeconds(30));

                return $normalized;
            }
        } catch (Throwable) {
            return $fallback;
        }

        return $fallback;
    }

    /**
     * Persist the active DATA provider in the database and invalidate cache.
     */
    public function setActiveDataProvider(string $provider, ?string $actorUserId = null): string
    {
        $normalized = strtolower(trim($provider));
        if (! in_array($normalized, self::ALLOWED_DATA_PROVIDERS, true)) {
            throw new InvalidArgumentException("Unsupported data provider [{$provider}].");
        }

        VtuProviderSetting::query()->updateOrCreate(
            ['key' => self::SETTING_KEY],
            [
                'value' => $normalized,
                'updated_by_user_id' => $actorUserId,
            ]
        );

        Cache::put(self::CACHE_KEY, $normalized, now()->addSeconds(30));

        return $normalized;
    }

    public function clearCache(): void
    {
        Cache::forget(self::CACHE_KEY);
    }

    /**
     * Persist the latest observed DataSnap wallet balance (in kobo) and timestamp.
     * Never overwrites a valid stored balance with null or negative values.
     */
    public function recordDataSnapObservedBalance(int $balanceKobo, string $source = 'transaction'): void
    {
        if ($balanceKobo < 0) {
            return;
        }

        $cleanSource = in_array($source, ['transaction', 'requery'], true) ? $source : 'transaction';

        try {
            if (! Schema::hasTable('vtu_provider_settings')) {
                return;
            }

            $observedAt = now()->toIso8601String();

            VtuProviderSetting::query()->updateOrCreate(
                ['key' => self::DATASNAP_LAST_BALANCE_KOBO_KEY],
                ['value' => (string) $balanceKobo]
            );
            VtuProviderSetting::query()->updateOrCreate(
                ['key' => self::DATASNAP_LAST_BALANCE_OBSERVED_AT_KEY],
                ['value' => $observedAt]
            );
            VtuProviderSetting::query()->updateOrCreate(
                ['key' => self::DATASNAP_LAST_BALANCE_SOURCE_KEY],
                ['value' => $cleanSource]
            );
        } catch (Throwable) {
            // Best-effort telemetry; never interrupt purchase or reconciliation flows.
        }
    }

    /**
     * Retrieve the last observed DataSnap wallet balance, if recorded.
     *
     * @return array{balance_kobo: int|null, currency: string, observed_at: string|null, source: string|null}
     */
    public function getDataSnapLastKnownBalance(): array
    {
        $empty = [
            'balance_kobo' => null,
            'currency' => 'NGN',
            'observed_at' => null,
            'source' => null,
        ];

        try {
            if (! Schema::hasTable('vtu_provider_settings')) {
                return $empty;
            }

            $rows = VtuProviderSetting::query()
                ->whereIn('key', [
                    self::DATASNAP_LAST_BALANCE_KOBO_KEY,
                    self::DATASNAP_LAST_BALANCE_OBSERVED_AT_KEY,
                    self::DATASNAP_LAST_BALANCE_SOURCE_KEY,
                ])
                ->pluck('value', 'key');

            $rawKobo = $rows->get(self::DATASNAP_LAST_BALANCE_KOBO_KEY);
            if (! is_string($rawKobo) || preg_match('/^\d+$/', trim($rawKobo)) !== 1) {
                return $empty;
            }

            $balanceKobo = (int) trim($rawKobo);
            $observedAt = $rows->get(self::DATASNAP_LAST_BALANCE_OBSERVED_AT_KEY);
            $source = $rows->get(self::DATASNAP_LAST_BALANCE_SOURCE_KEY);

            return [
                'balance_kobo' => $balanceKobo,
                'currency' => 'NGN',
                'observed_at' => is_string($observedAt) && trim($observedAt) !== '' ? trim($observedAt) : null,
                'source' => is_string($source) && trim($source) !== '' ? trim($source) : null,
            ];
        } catch (Throwable) {
            return $empty;
        }
    }

    private function resolveDefaultFallback(): string
    {
        $globalDriver = strtolower(trim((string) config('services.vtu.driver', 'datasnap')));
        if (in_array($globalDriver, [VtuProduct::PROVIDER_DATASNAP, VtuProduct::PROVIDER_AMIGO], true)) {
            return $globalDriver;
        }

        return VtuProduct::PROVIDER_DATASNAP;
    }
}
