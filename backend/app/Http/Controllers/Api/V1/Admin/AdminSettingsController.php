<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Services\Operations\PlatformSettingsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class AdminSettingsController extends Controller
{
    public function __construct(
        private readonly PlatformSettingsService $settingsService,
    ) {}

    public function show(): JsonResponse
    {
        return response()->json([
            'success' => true,
            'settings' => $this->settingsService->get(),
        ]);
    }

    public function update(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'support_email' => ['required', 'email', 'max:150'],
            'support_phone' => ['required', 'string', 'min:7', 'max:40'],
            'electricity_service_fee' => ['required', 'integer', 'min:0', 'max:5000'],
            'cable_tv_service_fee' => ['required', 'integer', 'min:0', 'max:5000'],
            'maintenance_mode' => ['required', 'boolean'],
            'maintenance_message' => ['nullable', 'string', 'max:300'],
            'first_deposit_bonus_enabled' => ['sometimes', 'boolean'],
            'first_deposit_min_ngn' => ['sometimes', 'integer', 'min:100', 'max:1000000'],
            'first_deposit_bonus_ngn' => ['sometimes', 'integer', 'min:0', 'max:10000'],
            'latest_android_version_code' => ['sometimes', 'integer', 'min:1', 'max:999999'],
            'android_update_url' => ['sometimes', 'url', 'max:500'],
            'android_force_update' => ['sometimes', 'boolean'],
        ]);

        $previous = $this->settingsService->get();
        $updated = $this->settingsService->update($validated);

        AuditLog::create([
            'actor_id' => $request->user()?->id,
            'action' => 'platform.settings_updated',
            'entity_type' => 'platform_settings',
            'entity_id' => null,
            'old_values' => $previous,
            'new_values' => $updated,
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Platform settings saved.',
            'settings' => $updated,
        ]);
    }

    public function publicStatus(): JsonResponse
    {
        $settings = $this->settingsService->get();

        return response()->json([
            'success' => true,
            'data' => [
                'maintenance_mode' => $settings['maintenance_mode'],
                'maintenance_message' => $settings['maintenance_message'],
                'support_email' => $settings['support_email'],
                'support_phone' => $settings['support_phone'],
                'first_deposit_bonus_enabled' => $settings['first_deposit_bonus_enabled'],
                'first_deposit_min_ngn' => $settings['first_deposit_min_ngn'],
                'first_deposit_bonus_ngn' => $settings['first_deposit_bonus_ngn'],
                'latest_android_version_code' => $settings['latest_android_version_code'],
                'android_update_url' => $settings['android_update_url'],
                'android_force_update' => $settings['android_force_update'],
                'popup_notice' => [
                    'active' => $settings['popup_notice_active']
                        && $settings['popup_notice_title'] !== ''
                        && $settings['popup_notice_message'] !== '',
                    'id' => $settings['popup_notice_id'],
                    'title' => $settings['popup_notice_title'],
                    'message' => $settings['popup_notice_message'],
                ],
            ],
        ]);
    }

    public function updatePopupNotice(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'active' => ['required', 'boolean'],
            'title' => ['required_if:active,true', 'nullable', 'string', 'max:120'],
            'message' => ['required_if:active,true', 'nullable', 'string', 'max:600'],
        ]);

        $active = (bool) $validated['active'];
        $previous = $this->settingsService->get();

        $patch = $active
            ? [
                'popup_notice_active' => true,
                'popup_notice_id' => (string) Str::uuid(),
                'popup_notice_title' => trim((string) ($validated['title'] ?? '')),
                'popup_notice_message' => trim((string) ($validated['message'] ?? '')),
            ]
            : [
                'popup_notice_active' => false,
            ];

        $updated = $this->settingsService->update($patch);

        AuditLog::create([
            'actor_id' => $request->user()?->id,
            'action' => 'platform.popup_notice_updated',
            'entity_type' => 'platform_settings',
            'entity_id' => null,
            'old_values' => [
                'popup_notice_active' => $previous['popup_notice_active'],
                'popup_notice_title' => $previous['popup_notice_title'],
            ],
            'new_values' => [
                'popup_notice_active' => $updated['popup_notice_active'],
                'popup_notice_id' => $updated['popup_notice_id'],
                'popup_notice_title' => $updated['popup_notice_title'],
            ],
        ]);

        return response()->json([
            'success' => true,
            'message' => $active ? 'Pop-up service alert published.' : 'Pop-up service alert cleared.',
            'popup_notice' => [
                'active' => $updated['popup_notice_active']
                    && $updated['popup_notice_title'] !== ''
                    && $updated['popup_notice_message'] !== '',
                'id' => $updated['popup_notice_id'],
                'title' => $updated['popup_notice_title'],
                'message' => $updated['popup_notice_message'],
            ],
        ]);
    }

    public function updateAppVersion(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'latest_android_version_code' => ['required', 'integer', 'min:1', 'max:999999'],
            'android_force_update' => ['required', 'boolean'],
            'android_update_url' => ['nullable', 'url', 'max:500'],
        ]);

        $previous = $this->settingsService->get();
        $patch = [
            'latest_android_version_code' => (int) $validated['latest_android_version_code'],
            'android_force_update' => (bool) $validated['android_force_update'],
        ];
        if (!empty($validated['android_update_url'])) {
            $patch['android_update_url'] = trim((string) $validated['android_update_url']);
        }

        $updated = $this->settingsService->update($patch);

        AuditLog::create([
            'actor_id' => $request->user()?->id,
            'action' => 'platform.app_update_settings_updated',
            'entity_type' => 'platform_settings',
            'entity_id' => null,
            'old_values' => [
                'latest_android_version_code' => $previous['latest_android_version_code'],
                'android_force_update' => $previous['android_force_update'],
                'android_update_url' => $previous['android_update_url'],
            ],
            'new_values' => [
                'latest_android_version_code' => $updated['latest_android_version_code'],
                'android_force_update' => $updated['android_force_update'],
                'android_update_url' => $updated['android_update_url'],
            ],
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Play Store update prompt settings saved.',
            'data' => [
                'latest_android_version_code' => $updated['latest_android_version_code'],
                'android_force_update' => $updated['android_force_update'],
                'android_update_url' => $updated['android_update_url'],
            ],
        ]);
    }

    /**
     * GET /api/v1/admin/platform/export-records
     *
     * Super Admin backup export of all testing/transactional records before clearing.
     */
    public function exportRecords(): JsonResponse
    {
        $exportTables = [
            'vtu_orders',
            'electricity_orders',
            'cable_tv_orders',
            'education_pin_orders',
            'deposits',
            'withdrawals',
            'wallet_transactions',
            'support_tickets',
            'ticket_messages',
            'audit_logs',
        ];

        $records = [];
        foreach ($exportTables as $table) {
            if (! Schema::hasTable($table)) {
                $records[$table] = [];
                continue;
            }
            $rows = DB::table($table)->orderByDesc('created_at')->limit(5000)->get();
            $records[$table] = $rows->map(static function ($row): array {
                $arr = (array) $row;
                unset($arr['idempotency_key'], $arr['token_encrypted'], $arr['pin_encrypted']);

                return $arr;
            })->all();
        }

        return response()->json([
            'success' => true,
            'exported_at' => now()->toIso8601String(),
            'data' => $records,
        ]);
    }

    /**
     * POST /api/v1/admin/platform/clear-records
     *
     * Super Admin only (PIN + confirmation protected): clears transactional & test activity
     * records before going live while preserving users, reseller profiles, products, DVAs, and settings.
     */
    public function clearRecords(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'confirmation' => ['required', 'string'],
            'reason' => ['required', 'string', 'min:5', 'max:255'],
            'reset_wallets' => ['sometimes', 'boolean'],
        ]);

        if (trim((string) $validated['confirmation']) !== 'CLEAR TEST RECORDS') {
            return response()->json([
                'success' => false,
                'message' => 'Confirmation must exactly match "CLEAR TEST RECORDS".',
            ], 422);
        }

        $resetWallets = (bool) ($validated['reset_wallets'] ?? false);
        $reason = trim((string) $validated['reason']);

        $tablesToClear = [
            'ticket_messages',
            'support_tickets',
            'wallet_transactions',
            'vtu_orders',
            'electricity_orders',
            'cable_tv_orders',
            'education_pin_orders',
            'deposits',
            'withdrawals',
            'payments',
            'notification_outbox',
            'otp_challenges',
            'idempotency_keys',
            'vtu_ng_webhook_events',
            'paystack_webhook_events',
            'monnify_webhook_events',
            'audit_logs',
        ];

        $counts = DB::transaction(function () use ($tablesToClear, $resetWallets, $request, $reason): array {
            $deleted = [];
            foreach ($tablesToClear as $table) {
                if (! Schema::hasTable($table)) {
                    continue;
                }
                $deleted[$table] = DB::table($table)->delete();
            }

            $walletsReset = 0;
            if ($resetWallets && Schema::hasTable('wallets')) {
                $walletsReset = DB::table('wallets')->update([
                    'available_balance_kobo' => 0,
                    'ledger_balance_kobo' => 0,
                ]);
            }

            AuditLog::create([
                'actor_id' => $request->user()->id,
                'action' => 'admin.platform.test_records_cleared',
                'entity_type' => 'platform',
                'new_values' => [
                    'reason' => $reason,
                    'reset_wallets' => $resetWallets,
                    'wallets_reset' => $walletsReset,
                    'deleted_counts' => $deleted,
                ],
                'ip_address' => $request->ip(),
                'user_agent' => Str::limit((string) $request->userAgent(), 255, ''),
            ]);

            return [
                'deleted' => $deleted,
                'wallets_reset' => $walletsReset,
            ];
        });

        return response()->json([
            'success' => true,
            'message' => 'Test records cleared successfully. Users, products, DVAs, and settings were preserved.',
            'data' => $counts,
        ]);
    }
}
