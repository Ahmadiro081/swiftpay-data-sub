<?php

namespace App\Http\Controllers\Api\V1\Admin;

use App\Exceptions\WalletSettlementException;
use App\Http\Controllers\Controller;
use App\Http\Middleware\EnforceIdempotencyKey;
use App\Models\User;
use App\Services\WalletLedgerService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class AdminWalletController extends Controller
{
    public function __construct(
        private readonly WalletLedgerService $walletLedgerService,
    ) {}

    /**
     * POST /api/v1/admin/wallets/adjust
     *
     * Super Admin only, idempotent, row-locked manual wallet credit/debit.
     */
    public function adjust(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'user_id' => ['nullable', 'uuid', 'required_without:target'],
            'target' => ['nullable', 'string', 'max:255', 'required_without:user_id'],
            'direction' => ['required', 'string', 'in:credit,debit'],
            'amount_kobo' => ['required', 'integer', 'min:100', 'max:500000000'],
            'reason' => ['required', 'string', 'min:8', 'max:500'],
        ]);

        /** @var User $actor */
        $actor = $request->user();
        $targetUserId = $this->resolveTargetUserId(
            $validated['user_id'] ?? null,
            $validated['target'] ?? null,
        );

        if ($targetUserId === null) {
            return response()->json([
                'success' => false,
                'message' => 'Target user account not found.',
            ], 404);
        }

        $idempotencyKey = $request->attributes->get(EnforceIdempotencyKey::REQUEST_ATTRIBUTE);
        $cleanKey = is_string($idempotencyKey) && $idempotencyKey !== '' ? $idempotencyKey : null;

        try {
            $result = $this->walletLedgerService->applyManualAdminAdjustment(
                actor: $actor,
                targetUserId: $targetUserId,
                direction: (string) $validated['direction'],
                amountKobo: (int) $validated['amount_kobo'],
                reason: (string) $validated['reason'],
                idempotencyKey: $cleanKey,
                ipAddress: $request->ip(),
                userAgent: $request->userAgent(),
            );
        } catch (WalletSettlementException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'error_code' => $e->reasonCode,
            ], $e->httpStatus);
        }

        return response()->json([
            'success' => true,
            'message' => sprintf(
                'Wallet %s of %s applied successfully.',
                $result['transaction']->direction,
                $result['transaction']->reference
            ),
            'data' => [
                'user' => [
                    'id' => (string) $result['user']->id,
                    'full_name' => (string) $result['user']->full_name,
                    'email' => (string) $result['user']->email,
                    'role' => (string) $result['user']->role,
                ],
                'wallet' => [
                    'id' => (string) $result['wallet']->id,
                    'currency' => (string) $result['wallet']->currency,
                    'available_balance_kobo' => (int) $result['wallet']->available_balance_kobo,
                    'ledger_balance_kobo' => (int) $result['wallet']->ledger_balance_kobo,
                    'locked_balance_kobo' => (int) $result['wallet']->locked_balance_kobo,
                    'status' => (string) $result['wallet']->status,
                ],
                'transaction' => [
                    'id' => (string) $result['transaction']->id,
                    'reference' => (string) $result['transaction']->reference,
                    'direction' => (string) $result['transaction']->direction,
                    'source' => (string) $result['transaction']->source,
                    'amount_kobo' => (int) $result['transaction']->amount_kobo,
                    'balance_before_kobo' => (int) $result['transaction']->balance_before_kobo,
                    'balance_after_kobo' => (int) $result['transaction']->balance_after_kobo,
                    'status' => (string) $result['transaction']->status,
                    'created_at' => $result['transaction']->created_at?->toIso8601String(),
                ],
            ],
        ]);
    }

    private function resolveTargetUserId(?string $userId, ?string $target): ?string
    {
        if (is_string($userId) && Str::isUuid($userId)) {
            return $userId;
        }

        if (! is_string($target) || trim($target) === '') {
            return null;
        }

        $clean = trim($target);
        if (Str::isUuid($clean)) {
            return $clean;
        }

        $found = User::query()
            ->whereRaw('LOWER(email) = ?', [strtolower($clean)])
            ->first(['id']);

        return $found !== null ? (string) $found->id : null;
    }
}
