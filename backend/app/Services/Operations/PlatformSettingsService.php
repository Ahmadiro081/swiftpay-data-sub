<?php

namespace App\Services\Operations;

use Illuminate\Support\Facades\Cache;

class PlatformSettingsService
{
    private const TEST_CACHE_KEY = 'danmusa:testing:platform_settings';

    /**
     * @return array{
     *   support_email: string,
     *   support_phone: string,
     *   electricity_service_fee: int,
     *   cable_tv_service_fee: int,
     *   maintenance_mode: bool,
     *   maintenance_message: string
     * }
     */
    public function defaults(): array
    {
        return [
            'support_email' => 'support@swiftpaydatasub.com.ng',
            'support_phone' => '08146557980',
            'electricity_service_fee' => 100,
            'cable_tv_service_fee' => 100,
            'maintenance_mode' => false,
            'maintenance_message' => 'Platform is undergoing scheduled maintenance. Purchases and wallet funding will resume shortly.',
            'first_deposit_bonus_enabled' => false,
            'first_deposit_min_ngn' => 1000,
            'first_deposit_bonus_ngn' => 50,
            'referral_signup_bonus_ngn' => 0,
            'referral_commission_percent' => 1.0,
            'referral_min_payout_ngn' => 500,
            'latest_android_version_code' => 7,
            'android_update_url' => 'https://play.google.com/store/apps/details?id=ng.swiftpaydatasub.app',
            'android_force_update' => false,
            'popup_notice_active' => false,
            'popup_notice_id' => '',
            'popup_notice_title' => '',
            'popup_notice_message' => '',
        ];
    }

    /**
     * @return array{
     *   support_email: string,
     *   support_phone: string,
     *   electricity_service_fee: int,
     *   cable_tv_service_fee: int,
     *   maintenance_mode: bool,
     *   maintenance_message: string
     * }
     */
    public function get(): array
    {
        $defaults = $this->defaults();

        if (app()->runningUnitTests()) {
            $stored = Cache::get(self::TEST_CACHE_KEY);

            return is_array($stored) ? $this->normalize($stored, $defaults) : $defaults;
        }

        $path = $this->storageFilePath();
        if (! is_file($path)) {
            return $defaults;
        }

        $raw = @file_get_contents($path);
        if (! is_string($raw) || trim($raw) === '') {
            return $defaults;
        }

        $decoded = json_decode($raw, true);

        return is_array($decoded) ? $this->normalize($decoded, $defaults) : $defaults;
    }

    /**
     * @param  array<string, mixed>  $attributes
     * @return array{
     *   support_email: string,
     *   support_phone: string,
     *   electricity_service_fee: int,
     *   cable_tv_service_fee: int,
     *   maintenance_mode: bool,
     *   maintenance_message: string
     * }
     */
    public function update(array $attributes): array
    {
        $merged = $this->normalize(array_merge($this->get(), $attributes), $this->defaults());

        if (app()->runningUnitTests()) {
            Cache::put(self::TEST_CACHE_KEY, $merged, now()->addHours(1));

            return $merged;
        }

        $path = $this->storageFilePath();
        $dir = dirname($path);
        if (! is_dir($dir)) {
            @mkdir($dir, 0755, true);
        }

        $encoded = json_encode($merged, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
        if (is_string($encoded)) {
            file_put_contents($path, $encoded . PHP_EOL, LOCK_EX);
        }

        return $merged;
    }

    public function isMaintenanceMode(): bool
    {
        return $this->get()['maintenance_mode'];
    }

    private function storageFilePath(): string
    {
        return storage_path('app/platform_settings.json');
    }

    /**
     * @param  array<string, mixed>  $input
     * @param  array<string, mixed>  $defaults
     * @return array{
     *   support_email: string,
     *   support_phone: string,
     *   electricity_service_fee: int,
     *   cable_tv_service_fee: int,
     *   maintenance_mode: bool,
     *   maintenance_message: string
     * }
     */
    private function normalize(array $input, array $defaults): array
    {
        $email = trim((string) ($input['support_email'] ?? $defaults['support_email']));
        $phone = trim((string) ($input['support_phone'] ?? $defaults['support_phone']));
        $msg = trim((string) ($input['maintenance_message'] ?? $defaults['maintenance_message']));

        return [
            'support_email' => $email !== '' ? $email : (string) $defaults['support_email'],
            'support_phone' => $phone !== '' ? $phone : (string) $defaults['support_phone'],
            'electricity_service_fee' => max(0, min(5000, (int) ($input['electricity_service_fee'] ?? $defaults['electricity_service_fee']))),
            'cable_tv_service_fee' => max(0, min(5000, (int) ($input['cable_tv_service_fee'] ?? $defaults['cable_tv_service_fee']))),
            'maintenance_mode' => filter_var($input['maintenance_mode'] ?? $defaults['maintenance_mode'], FILTER_VALIDATE_BOOLEAN),
            'maintenance_message' => $msg !== '' ? $msg : (string) $defaults['maintenance_message'],
            'first_deposit_bonus_enabled' => filter_var($input['first_deposit_bonus_enabled'] ?? $defaults['first_deposit_bonus_enabled'], FILTER_VALIDATE_BOOLEAN),
            'first_deposit_min_ngn' => max(100, min(1000000, (int) ($input['first_deposit_min_ngn'] ?? $defaults['first_deposit_min_ngn']))),
            'first_deposit_bonus_ngn' => max(0, min(10000, (int) ($input['first_deposit_bonus_ngn'] ?? $defaults['first_deposit_bonus_ngn']))),
            'referral_signup_bonus_ngn' => max(0, min(100000, (int) ($input['referral_signup_bonus_ngn'] ?? $defaults['referral_signup_bonus_ngn']))),
            'referral_commission_percent' => max(0.0, min(50.0, round((float) ($input['referral_commission_percent'] ?? $defaults['referral_commission_percent']), 2))),
            'referral_min_payout_ngn' => max(0, min(1000000, (int) ($input['referral_min_payout_ngn'] ?? $defaults['referral_min_payout_ngn']))),
            'latest_android_version_code' => max(1, min(999999, (int) ($input['latest_android_version_code'] ?? $defaults['latest_android_version_code']))),
            'android_update_url' => trim((string) ($input['android_update_url'] ?? $defaults['android_update_url'])) ?: (string) $defaults['android_update_url'],
            'android_force_update' => filter_var($input['android_force_update'] ?? $defaults['android_force_update'], FILTER_VALIDATE_BOOLEAN),
            'popup_notice_active' => filter_var($input['popup_notice_active'] ?? $defaults['popup_notice_active'], FILTER_VALIDATE_BOOLEAN),
            'popup_notice_id' => trim((string) ($input['popup_notice_id'] ?? $defaults['popup_notice_id'])),
            'popup_notice_title' => mb_substr(trim((string) ($input['popup_notice_title'] ?? $defaults['popup_notice_title'])), 0, 120),
            'popup_notice_message' => mb_substr(trim((string) ($input['popup_notice_message'] ?? $defaults['popup_notice_message'])), 0, 600),
        ];
    }
}
