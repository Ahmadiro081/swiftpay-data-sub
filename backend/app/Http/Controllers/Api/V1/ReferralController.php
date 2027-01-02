<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Models\WalletTransaction;
use App\Services\Operations\PlatformSettingsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ReferralController extends Controller
{
    /**
     * GET /api/v1/referrals
     *
     * Return the authenticated user's referral code, invited users,
     * earned referral commissions, and the active commission rate.
     */
    public function index(Request $request, PlatformSettingsService $settingsService): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $settings = $settingsService->get();

        $referrals = User::query()
            ->where('referred_by', $user->id)
            ->orderByDesc('created_at')
            ->limit(100)
            ->get(['id', 'full_name', 'email', 'role', 'status', 'created_at'])
            ->map(static fn (User $row): array => [
                'id' => (string) $row->id,
                'name' => (string) $row->full_name,
                'full_name' => (string) $row->full_name,
                'email' => (string) $row->email,
                'account_type' => (string) ($row->role ?? 'customer'),
                'status' => (string) $row->status,
                'joined_at' => $row->created_at?->toIso8601String(),
                'created_at' => $row->created_at?->toIso8601String(),
            ])
            ->values();

        $commissions = WalletTransaction::query()
            ->where('user_id', $user->id)
            ->where('source', WalletTransaction::SOURCE_COMMISSION_PAYOUT)
            ->where('direction', WalletTransaction::DIRECTION_CREDIT)
            ->orderByDesc('created_at')
            ->limit(100)
            ->get(['id', 'reference', 'amount_kobo', 'status', 'description', 'created_at'])
            ->map(static fn (WalletTransaction $tx): array => [
                'id' => (string) $tx->id,
                'reference' => (string) $tx->reference,
                'amount_kobo' => (int) $tx->amount_kobo,
                'status' => (string) $tx->status,
                'description' => $tx->description !== null ? (string) $tx->description : null,
                'created_at' => $tx->created_at?->toIso8601String(),
            ])
            ->values();

        $totalReferrals = User::query()->where('referred_by', $user->id)->count();
        $activeReferrals = User::query()
            ->where('referred_by', $user->id)
            ->whereRaw('LOWER(status) = ?', ['active'])
            ->count();
        $totalCommissionKobo = (int) WalletTransaction::query()
            ->where('user_id', $user->id)
            ->where('source', WalletTransaction::SOURCE_COMMISSION_PAYOUT)
            ->where('direction', WalletTransaction::DIRECTION_CREDIT)
            ->sum('amount_kobo');

        return response()->json([
            'success' => true,
            'message' => 'Referral overview retrieved successfully.',
            'data' => [
                'referral_code' => (string) ($user->referral_code ?? ''),
                'commission_percent' => (float) ($settings['referral_commission_percent'] ?? 1.0),
                'total_referrals' => $totalReferrals,
                'active_referrals' => $activeReferrals,
                'total_commission_kobo' => $totalCommissionKobo,
                'referrals' => $referrals,
                'commissions' => $commissions,
            ],
        ]);
    }
}
