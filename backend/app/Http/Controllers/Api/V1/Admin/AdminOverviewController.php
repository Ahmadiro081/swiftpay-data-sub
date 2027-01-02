<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Deposit;
use App\Models\SupportTicket;
use App\Models\User;
use App\Models\Wallet;
use App\Models\WalletTransaction;
use App\Models\Withdrawal;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class AdminOverviewController extends Controller
{
    /**
     * GET /api/v1/admin/overview
     */
    public function index(Request $request): JsonResponse
    {
        $totalUsers = User::query()->count();
        $customers = User::query()->whereRaw('LOWER(role) = ?', ['customer'])->count();
        $resellers = User::query()->whereRaw('LOWER(role) = ?', ['reseller'])->count();
        $staff = User::query()->whereIn('role', ['admin', 'super_admin', 'staff'])->count();
        $activeUsers = User::query()->whereRaw('LOWER(status) = ?', ['active'])->count();
        $pendingVerificationUsers = User::query()
            ->where(static function ($q): void {
                $q->whereRaw('LOWER(status) = ?', ['pending'])
                    ->orWhereRaw('LOWER(status) = ?', ['pending_verification']);
            })
            ->count();
        $suspendedUsers = User::query()->whereRaw('LOWER(status) = ?', ['suspended'])->count();

        $totalWallets = Wallet::query()->count();
        $activeWallets = Wallet::query()->whereRaw('LOWER(status) = ?', ['active'])->count();
        $totalAvailableKobo = (int) Wallet::query()->sum('available_balance_kobo');
        $totalLockedKobo = (int) Wallet::query()->sum('locked_balance_kobo');
        $totalFloatKobo = $totalAvailableKobo + $totalLockedKobo;

        $totalTx = WalletTransaction::query()->count();
        $successfulTx = WalletTransaction::query()->whereRaw('LOWER(status) = ?', ['successful'])->count();
        $pendingTx = WalletTransaction::query()->whereRaw('LOWER(status) = ?', ['pending'])->count();
        $failedTx = WalletTransaction::query()->whereRaw('LOWER(status) = ?', ['failed'])->count();
        $reversedTx = WalletTransaction::query()->whereRaw('LOWER(status) = ?', ['reversed'])->count();
        $totalVolumeKobo = (int) WalletTransaction::query()
            ->whereRaw('LOWER(status) = ?', ['successful'])
            ->sum('amount_kobo');
        $creditVolumeKobo = (int) WalletTransaction::query()
            ->whereRaw('LOWER(status) = ?', ['successful'])
            ->whereRaw('LOWER(direction) = ?', ['credit'])
            ->sum('amount_kobo');
        $debitVolumeKobo = (int) WalletTransaction::query()
            ->whereRaw('LOWER(status) = ?', ['successful'])
            ->whereRaw('LOWER(direction) = ?', ['debit'])
            ->sum('amount_kobo');

        $totalDeposits = Deposit::query()->count();
        $pendingDeposits = Deposit::query()->whereRaw('LOWER(status) = ?', ['pending'])->count();
        $approvedDeposits = Deposit::query()
            ->whereIn('status', ['approved', 'Approved', 'successful', 'Successful', 'completed', 'Completed'])
            ->count();
        $rejectedDeposits = Deposit::query()
            ->whereIn('status', ['rejected', 'Rejected', 'failed', 'Failed'])
            ->count();
        $expiredDeposits = Deposit::query()->whereRaw('LOWER(status) = ?', ['expired'])->count();
        $reconciliationDeposits = Deposit::query()
            ->whereIn('status', ['reconciliation_required', 'review'])
            ->count();
        $pendingDepositsVolumeKobo = (int) Deposit::query()
            ->whereRaw('LOWER(status) = ?', ['pending'])
            ->sum('amount_kobo');
        $approvedDepositsVolumeKobo = (int) Deposit::query()
            ->whereIn('status', ['approved', 'Approved', 'successful', 'Successful', 'completed', 'Completed'])
            ->sum('amount_kobo');

        $totalWithdrawals = Withdrawal::query()->count();
        $pendingWithdrawals = Withdrawal::query()->whereRaw('LOWER(status) = ?', ['pending'])->count();
        $approvedWithdrawals = Withdrawal::query()
            ->whereIn('status', ['approved', 'Approved', 'completed', 'Completed'])
            ->count();
        $rejectedWithdrawals = Withdrawal::query()
            ->whereIn('status', ['rejected', 'Rejected', 'failed', 'Failed'])
            ->count();
        $pendingWithdrawalsVolumeKobo = (int) Withdrawal::query()
            ->whereRaw('LOWER(status) = ?', ['pending'])
            ->sum('amount_kobo');
        $approvedWithdrawalsVolumeKobo = (int) Withdrawal::query()
            ->whereIn('status', ['approved', 'Approved', 'completed', 'Completed'])
            ->sum('amount_kobo');

        $totalTickets = SupportTicket::query()->count();
        $openTickets = SupportTicket::query()->whereRaw('LOWER(status) = ?', ['open'])->count();
        $inProgressTickets = SupportTicket::query()
            ->whereIn('status', ['in_progress', 'In Progress'])
            ->count();
        $resolvedTickets = SupportTicket::query()->whereRaw('LOWER(status) = ?', ['resolved'])->count();
        $closedTickets = SupportTicket::query()->whereRaw('LOWER(status) = ?', ['closed'])->count();

        $totalAuditLogs = AuditLog::query()->count();

        return response()->json([
            'success' => true,
            'message' => 'Platform overview metrics retrieved successfully.',
            'data' => [
                'users' => [
                    'total' => $totalUsers,
                    'customers' => $customers,
                    'resellers' => $resellers,
                    'staff' => $staff,
                    'active' => $activeUsers,
                    'pending_verification' => $pendingVerificationUsers,
                    'suspended' => $suspendedUsers,
                ],
                'wallets' => [
                    'total_float_kobo' => $totalFloatKobo,
                    'total_available_kobo' => $totalAvailableKobo,
                    'total_locked_kobo' => $totalLockedKobo,
                    'total_wallets' => $totalWallets,
                    'active_wallets' => $activeWallets,
                ],
                'transactions' => [
                    'total' => $totalTx,
                    'successful' => $successfulTx,
                    'pending' => $pendingTx,
                    'failed' => $failedTx,
                    'reversed' => $reversedTx,
                    'total_volume_kobo' => $totalVolumeKobo,
                    'credit_volume_kobo' => $creditVolumeKobo,
                    'debit_volume_kobo' => $debitVolumeKobo,
                ],
                'deposits' => [
                    'total' => $totalDeposits,
                    'pending' => $pendingDeposits,
                    'approved' => $approvedDeposits,
                    'rejected' => $rejectedDeposits,
                    'expired' => $expiredDeposits,
                    'reconciliation_required' => $reconciliationDeposits,
                    'pending_volume_kobo' => $pendingDepositsVolumeKobo,
                    'approved_volume_kobo' => $approvedDepositsVolumeKobo,
                ],
                'withdrawals' => [
                    'total' => $totalWithdrawals,
                    'pending' => $pendingWithdrawals,
                    'approved' => $approvedWithdrawals,
                    'rejected' => $rejectedWithdrawals,
                    'pending_volume_kobo' => $pendingWithdrawalsVolumeKobo,
                    'approved_volume_kobo' => $approvedWithdrawalsVolumeKobo,
                ],
                'support_tickets' => [
                    'total' => $totalTickets,
                    'open' => $openTickets,
                    'in_progress' => $inProgressTickets,
                    'resolved' => $resolvedTickets,
                    'closed' => $closedTickets,
                ],
                'audit_logs' => [
                    'total' => $totalAuditLogs,
                ],
            ],
        ]);
    }
}
