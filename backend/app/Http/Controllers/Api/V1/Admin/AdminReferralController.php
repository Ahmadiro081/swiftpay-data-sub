<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\User;
use App\Models\WalletTransaction;
use App\Services\Operations\PlatformSettingsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class AdminReferralController extends Controller
{
    /**
     * GET /api/v1/admin/referrals
     */
    public function index(PlatformSettingsService $settingsService): JsonResponse
    {
        $settings = $settingsService->get();

        $referralCounts = User::query()
            ->select('referred_by', DB::raw('COUNT(*) as referrals_count'))
            ->whereNotNull('referred_by')
            ->groupBy('referred_by');

        $commissionSums = WalletTransaction::query()
            ->select('user_id', DB::raw('SUM(amount_kobo) as commission_kobo'))
            ->where('source', WalletTransaction::SOURCE_COMMISSION_PAYOUT)
            ->where('direction', WalletTransaction::DIRECTION_CREDIT)
            ->groupBy('user_id');

        $items = User::query()
            ->leftJoinSub($referralCounts, 'ref_counts', 'ref_counts.referred_by', '=', 'users.id')
            ->leftJoinSub($commissionSums, 'com_sums', 'com_sums.user_id', '=', 'users.id')
            ->where(function ($q): void {
                $q->where('ref_counts.referrals_count', '>', 0)
                    ->orWhere('com_sums.commission_kobo', '>', 0);
            })
            ->orderByDesc(DB::raw('COALESCE(ref_counts.referrals_count, 0)'))
            ->limit(100)
            ->get([
                'users.id',
                'users.full_name',
                'users.email',
                'users.role',
                'users.status',
                DB::raw('COALESCE(ref_counts.referrals_count, 0) as referrals_count'),
                DB::raw('COALESCE(com_sums.commission_kobo, 0) as commission_kobo'),
            ])
            ->map(static fn ($row): array => [
                'id' => (string) $row->id,
                'full_name' => (string) $row->full_name,
                'email' => (string) $row->email,
                'role' => (string) $row->role,
                'status' => (string) $row->status,
                'referrals_count' => (int) $row->referrals_count,
                'commission_kobo' => (int) $row->commission_kobo,
            ])
            ->values();

        $totalReferrals = User::query()->whereNotNull('referred_by')->count();
        $totalCommissionsKobo = (int) WalletTransaction::query()
            ->where('source', WalletTransaction::SOURCE_COMMISSION_PAYOUT)
            ->where('direction', WalletTransaction::DIRECTION_CREDIT)
            ->sum('amount_kobo');

        return response()->json([
            'success' => true,
            'message' => 'Referral management data retrieved successfully.',
            'data' => [
                'items' => $items,
                'summary' => [
                    'total_referrals' => $totalReferrals,
                    'total_commissions_kobo' => $totalCommissionsKobo,
                ],
                'rules' => [
                    'signup_bonus_ngn' => (int) ($settings['referral_signup_bonus_ngn'] ?? 0),
                    'commission_percent' => (float) ($settings['referral_commission_percent'] ?? 1.0),
                    'min_payout_ngn' => (int) ($settings['referral_min_payout_ngn'] ?? 500),
                ],
            ],
        ]);
    }

    /**
     * PATCH /api/v1/admin/referrals/rules
     */
    public function updateRules(Request $request, PlatformSettingsService $settingsService): JsonResponse
    {
        $validated = $request->validate([
            'commission_percent' => ['required', 'numeric', 'min:0', 'max:50'],
            'min_payout_ngn' => ['sometimes', 'integer', 'min:0', 'max:1000000'],
            'min_payout_naira' => ['sometimes', 'integer', 'min:0', 'max:1000000'],
            'signup_bonus_ngn' => ['sometimes', 'integer', 'min:0', 'max:100000'],
            'signup_bonus_naira' => ['sometimes', 'integer', 'min:0', 'max:100000'],
        ]);

        $previous = $settingsService->get();
        $nextPayload = [
            'referral_commission_percent' => round((float) $validated['commission_percent'], 2),
        ];
        if (array_key_exists('min_payout_ngn', $validated)) {
            $nextPayload['referral_min_payout_ngn'] = (int) $validated['min_payout_ngn'];
        } elseif (array_key_exists('min_payout_naira', $validated)) {
            $nextPayload['referral_min_payout_ngn'] = (int) $validated['min_payout_naira'];
        }
        if (array_key_exists('signup_bonus_ngn', $validated)) {
            $nextPayload['referral_signup_bonus_ngn'] = (int) $validated['signup_bonus_ngn'];
        } elseif (array_key_exists('signup_bonus_naira', $validated)) {
            $nextPayload['referral_signup_bonus_ngn'] = (int) $validated['signup_bonus_naira'];
        }

        $updated = $settingsService->update($nextPayload);

        AuditLog::create([
            'actor_id' => $request->user()->id,
            'action' => 'admin.referrals.rules_updated',
            'entity_type' => 'platform_settings',
            'old_values' => [
                'referral_commission_percent' => $previous['referral_commission_percent'] ?? 1.0,
            ],
            'new_values' => [
                'referral_commission_percent' => $updated['referral_commission_percent'],
            ],
            'ip_address' => $request->ip(),
            'user_agent' => Str::limit((string) $request->userAgent(), 255, ''),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Referral commission rules updated.',
            'data' => [
                'rules' => [
                    'commission_percent' => (float) $updated['referral_commission_percent'],
                    'min_payout_ngn' => (int) $updated['referral_min_payout_ngn'],
                ],
            ],
        ]);
    }
}
