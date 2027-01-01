<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models\Wallet;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class WalletController extends Controller
{
    public function balance(Request $request)
    {
        $wallet = Wallet::where('user_id', $request->user()->id)->first();

        if (!$wallet) {
            return response()->json([
                'success' => false,
                'message' => 'Wallet not found.',
            ], 404);
        }

        return response()->json([
            'success' => true,
            'data' => [
                'currency' => $wallet->currency,
                'available_balance_kobo' => $wallet->available_balance_kobo,
                'ledger_balance_kobo' => $wallet->ledger_balance_kobo,
                'locked_balance_kobo' => $wallet->locked_balance_kobo,
                'status' => $wallet->status,
            ],
        ]);
    }

    public function transactions(Request $request)
    {
        $transactions = DB::table('wallet_transactions')
            ->leftJoin('vtu_orders', 'vtu_orders.id', '=', 'wallet_transactions.related_order_id')
            ->select([
                'wallet_transactions.id',
                'wallet_transactions.reference',
                'wallet_transactions.direction',
                'wallet_transactions.source',
                'wallet_transactions.amount_kobo',
                'wallet_transactions.balance_before_kobo',
                'wallet_transactions.balance_after_kobo',
                'wallet_transactions.status',
                'wallet_transactions.description',
                'wallet_transactions.created_at',
                'vtu_orders.status as order_status',
                'vtu_orders.reference as order_reference',
            ])
            ->where('wallet_transactions.user_id', $request->user()->id)
            ->orderByDesc('wallet_transactions.created_at')
            ->paginate(20);

        $transactions->through(function ($row) {
            if (
                strtolower((string) ($row->direction ?? '')) === 'debit'
                && is_string($row->order_status ?? null)
                && trim($row->order_status) !== ''
            ) {
                $row->status = strtolower(trim($row->order_status));
            }

            return $row;
        });

        return response()->json([
            'success' => true,
            'data' => $transactions,
        ]);
    }
}