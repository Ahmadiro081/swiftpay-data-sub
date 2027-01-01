<?php

namespace App\Http\Controllers\Api;

use App\Exceptions\PaymentGatewayException;
use App\Exceptions\WalletSettlementException;
use App\Http\Controllers\Controller;
use App\Models\MonnifyWebhookEvent;
use App\Services\Payments\MonnifyDepositService;
use App\Services\Payments\MonnifyService;
use Carbon\CarbonImmutable;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

class MonnifyWebhookController extends Controller
{
    private const SIGNATURE_HEADER = 'Monnify-Signature';

    /**
     * @var list<string>
     */
    private const SUPPORTED_EVENTS = [
        'SUCCESSFUL_TRANSACTION',
        'FAILED_TRANSACTION',
    ];

    public function __construct(
        private readonly MonnifyService $monnifyService,
        private readonly MonnifyDepositService $monnifyDepositService,
    ) {}

    public function handle(Request $request): JsonResponse
    {
        $rawPayload = $request->getContent();
        $signature = $request->header(self::SIGNATURE_HEADER);

        if (! $this->monnifyService->isValidWebhookSignature($rawPayload, is_string($signature) ? $signature : null)) {
            Log::warning('Rejected Monnify webhook with missing or invalid signature.', [
                'ip' => $request->ip(),
            ]);

            return response()->json([
                'success' => false,
                'message' => 'Invalid webhook signature.',
            ], 401);
        }

        $payload = json_decode($rawPayload, true);
        if (! is_array($payload)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid webhook JSON payload.',
            ], 400);
        }

        $eventType = strtoupper(trim((string) ($payload['eventType'] ?? '')));
        $eventData = is_array($payload['eventData'] ?? null) ? $payload['eventData'] : [];
        $transactionReference = trim((string) ($eventData['transactionReference'] ?? ''));
        $paymentReference = trim((string) ($eventData['paymentReference'] ?? ''));
        $product = is_array($eventData['product'] ?? null) ? $eventData['product'] : [];
        $accountReference = trim((string) ($product['reference'] ?? ''));
        $eventHash = hash('sha256', $rawPayload);

        if ($eventType === '' || ! in_array($eventType, self::SUPPORTED_EVENTS, true)) {
            return response()->json([
                'success' => true,
                'message' => 'Monnify webhook event ignored.',
                'data' => [
                    'event_type' => $eventType,
                    'processed' => false,
                ],
            ], 200);
        }

        if ($transactionReference === '' || preg_match('/^[\x21-\x7E]{1,128}$/', $transactionReference) !== 1) {
            return response()->json([
                'success' => false,
                'message' => 'Webhook payload missing a valid transactionReference.',
            ], 400);
        }

        // Replay & duplicate delivery protection.
        $existingByHash = MonnifyWebhookEvent::query()->where('event_hash', $eventHash)->first();
        if ($existingByHash !== null && $existingByHash->status === MonnifyWebhookEvent::STATUS_PROCESSED) {
            return response()->json([
                'success' => true,
                'message' => 'Duplicate Monnify webhook acknowledged.',
                'data' => [
                    'processed' => false,
                    'duplicate' => true,
                    'transaction_reference' => $transactionReference,
                ],
            ], 200);
        }

        $existingByTx = MonnifyWebhookEvent::query()
            ->where('transaction_reference', $transactionReference)
            ->first();
        if ($existingByTx !== null && $existingByTx->status === MonnifyWebhookEvent::STATUS_PROCESSED) {
            return response()->json([
                'success' => true,
                'message' => 'Transaction already processed via Monnify webhook.',
                'data' => [
                    'processed' => false,
                    'duplicate' => true,
                    'transaction_reference' => $transactionReference,
                ],
            ], 200);
        }

        try {
            $webhookRecord = $existingByTx ?? $existingByHash ?? MonnifyWebhookEvent::create([
                'event_hash' => $eventHash,
                'transaction_reference' => $transactionReference,
                'payment_reference' => $paymentReference !== '' ? $paymentReference : null,
                'event_type' => $eventType,
                'account_reference' => $accountReference !== '' ? $accountReference : null,
                'status' => MonnifyWebhookEvent::STATUS_RECEIVED,
            ]);
        } catch (QueryException) {
            return response()->json([
                'success' => true,
                'message' => 'Concurrent duplicate Monnify webhook acknowledged.',
                'data' => [
                    'processed' => false,
                    'duplicate' => true,
                    'transaction_reference' => $transactionReference,
                ],
            ], 200);
        }

        try {
            // Always re-verify server-side with Monnify before crediting or rejecting.
            $result = $this->monnifyDepositService->verifyAndSettleTransaction($transactionReference);
        } catch (WalletSettlementException $e) {
            $webhookRecord->forceFill([
                'status' => $e->reasonCode === 'account_not_found'
                    ? MonnifyWebhookEvent::STATUS_IGNORED
                    : MonnifyWebhookEvent::STATUS_REJECTED,
                'note' => $e->reasonCode,
                'processed_at' => CarbonImmutable::now(),
            ])->save();

            if ($e->reasonCode === 'account_not_found') {
                return response()->json([
                    'success' => true,
                    'message' => 'Webhook received; virtual account not recognized.',
                    'data' => [
                        'processed' => false,
                        'settled' => false,
                        'reason' => $e->reasonCode,
                    ],
                ], 200);
            }

            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        } catch (PaymentGatewayException $e) {
            Log::warning('Temporary Monnify verification failure during webhook delivery.', [
                'transaction_reference' => $transactionReference,
            ]);

            return response()->json([
                'success' => false,
                'message' => 'Temporary Monnify verification failure.',
            ], 503);
        }

        $webhookRecord->forceFill([
            'deposit_id' => $result['deposit']->id,
            'status' => MonnifyWebhookEvent::STATUS_PROCESSED,
            'note' => $result['settled'] ? 'settled' : ($result['already_settled'] ? 'already_settled' : 'updated'),
            'processed_at' => CarbonImmutable::now(),
        ])->save();

        return response()->json([
            'success' => true,
            'message' => 'Monnify webhook processed.',
            'data' => [
                'processed' => true,
                'settled' => $result['settled'],
                'already_settled' => $result['already_settled'],
                'deposit_reference' => $result['deposit']->reference,
                'transaction_reference' => $transactionReference,
            ],
        ], 200);
    }
}
