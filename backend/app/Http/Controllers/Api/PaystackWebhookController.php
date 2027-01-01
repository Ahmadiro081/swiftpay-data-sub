<?php

namespace App\Http\Controllers\Api;

use App\Contracts\Integrations\PaymentGatewayInterface;
use App\Exceptions\PaymentGatewayException;
use App\Exceptions\WalletSettlementException;
use App\Http\Controllers\Controller;
use App\Models\Payment;
use App\Models\PaystackWebhookEvent;
use App\Models\SecurityEvent;
use App\Services\Payments\PaystackVirtualAccountService;
use App\Services\Security\SecurityEventService;
use App\Services\WalletLedgerService;
use Carbon\CarbonImmutable;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

class PaystackWebhookController extends Controller
{
    private const SIGNATURE_HEADER = 'X-Paystack-Signature';

    /**
     * @var list<string>
     */
    private const SUPPORTED_EVENTS = [
        'charge.success',
        'dedicatedaccount.assign.success',
        'dedicatedaccount.assign.failed',
        'customeridentification.success',
        'customeridentification.failed',
    ];

    public function __construct(
        private readonly PaymentGatewayInterface $paymentGateway,
        private readonly WalletLedgerService $walletLedgerService,
        private readonly PaystackVirtualAccountService $virtualAccountService,
        private readonly ?SecurityEventService $securityEventService = null,
    ) {}

    public function handle(Request $request): JsonResponse
    {
        $rawPayload = $request->getContent();
        $signature = $request->header(self::SIGNATURE_HEADER);

        // Validate HMAC-SHA512 signature against exact raw payload before parsing or DB access.
        if (! $this->paymentGateway->isValidWebhookSignature($rawPayload, is_string($signature) ? $signature : null)) {
            Log::warning('Rejected Paystack webhook with missing or invalid signature.', [
                'ip' => $request->ip(),
            ]);

            $securityEvents = $this->securityEventService ?? app(SecurityEventService::class);
            $maskedIp = $securityEvents->maskIp($request->ip()) ?? 'unknown';
            $securityEvents->record(
                eventType: SecurityEvent::EVENT_PAYSTACK_INVALID_SIGNATURE,
                severity: SecurityEvent::SEVERITY_WARNING,
                sourceIp: $request->ip(),
                metadata: [
                    'header_present' => is_string($signature) && trim($signature) !== '',
                    'payload_bytes' => strlen($rawPayload),
                ],
                dedupeKey: "paystack_invalid_sig:{$maskedIp}",
                dedupeTtlSeconds: 60,
            );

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

        $event = strtolower(trim((string) ($payload['event'] ?? '')));
        if (! in_array($event, self::SUPPORTED_EVENTS, true)) {
            return response()->json([
                'success' => true,
                'message' => 'Webhook event ignored.',
                'data' => [
                    'event' => $event,
                    'processed' => false,
                ],
            ], 200);
        }

        $data = is_array($payload['data'] ?? null) ? $payload['data'] : [];
        $eventHash = hash('sha256', $rawPayload);

        // Replay & duplicate webhook delivery protection.
        $existingEvent = PaystackWebhookEvent::query()->where('event_hash', $eventHash)->first();
        if ($existingEvent !== null && $existingEvent->status === PaystackWebhookEvent::STATUS_PROCESSED) {
            $duplicateData = [
                'event' => $event,
                'processed' => false,
                'duplicate' => true,
            ];
            if ($event === 'charge.success') {
                $duplicateData['settled'] = false;
                $duplicateData['already_settled'] = true;
            }

            return response()->json([
                'success' => true,
                'message' => 'Webhook already processed.',
                'data' => $duplicateData,
            ], 200);
        }

        $customerCode = trim((string) ($data['customer']['customer_code'] ?? ($data['customer_code'] ?? '')));
        $reference = trim((string) ($data['reference'] ?? ''));

        try {
            $webhookRecord = $existingEvent ?? PaystackWebhookEvent::create([
                'event_hash' => $eventHash,
                'event_type' => $event,
                'reference' => $reference !== '' ? $reference : null,
                'customer_code' => $customerCode !== '' ? $customerCode : null,
                'status' => PaystackWebhookEvent::STATUS_RECEIVED,
            ]);
        } catch (QueryException $e) {
            if (! $this->isDuplicateEventHashException($e)) {
                throw $e;
            }

            $duplicateData = [
                'event' => $event,
                'processed' => false,
                'duplicate' => true,
            ];
            if ($event === 'charge.success') {
                $duplicateData['settled'] = false;
                $duplicateData['already_settled'] = true;
            }

            return response()->json([
                'success' => true,
                'message' => 'Webhook already processed.',
                'data' => $duplicateData,
            ], 200);
        }

        if ($event === 'charge.success') {
            return $this->handleChargeSuccess($webhookRecord, $data, $reference);
        }

        return $this->handleDvaOrIdentificationEvent($webhookRecord, $event, $data);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function handleChargeSuccess(PaystackWebhookEvent $webhookRecord, array $data, string $reference): JsonResponse
    {
        if ($reference === '' || preg_match('/^[\x21-\x7E]{1,128}$/', $reference) !== 1) {
            $this->markEvent($webhookRecord, PaystackWebhookEvent::STATUS_REJECTED, 'Missing valid payment reference.');

            return response()->json([
                'success' => false,
                'message' => 'Webhook payload missing a valid payment reference.',
            ], 400);
        }

        $channel = strtolower(trim((string) ($data['channel'] ?? '')));
        $authorization = is_array($data['authorization'] ?? null) ? $data['authorization'] : [];
        $receiverAccountNumber = trim((string) ($authorization['receiver_bank_account_number'] ?? ''));
        $isExistingCheckoutPayment = Payment::query()->where('reference', $reference)->exists();
        $isDedicatedNuban = ! $isExistingCheckoutPayment && ($channel === 'dedicated_nuban' || $receiverAccountNumber !== '');

        try {
            // Never credit directly from webhook payload; always re-verify server-side with Paystack.
            $result = $isDedicatedNuban
                ? $this->walletLedgerService->verifyAndSettlePaystackVirtualAccountDeposit($reference)
                : $this->walletLedgerService->verifyAndSettlePaystackDeposit($reference);
        } catch (WalletSettlementException $e) {
            Log::warning('Paystack webhook settlement rejected.', [
                'reference' => $reference,
                'reason' => $e->reasonCode,
            ]);

            if ($e->reasonCode === 'payment_not_found' || $e->reasonCode === 'virtual_account_not_found') {
                $this->markEvent($webhookRecord, PaystackWebhookEvent::STATUS_IGNORED, $e->reasonCode);

                return response()->json([
                    'success' => true,
                    'message' => 'Webhook received; payment reference or virtual account not recognized.',
                    'data' => [
                        'processed' => false,
                        'settled' => false,
                        'reason' => $e->reasonCode,
                    ],
                ], 200);
            }

            $this->markEvent($webhookRecord, PaystackWebhookEvent::STATUS_REJECTED, $e->reasonCode);

            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        } catch (PaymentGatewayException $e) {
            Log::warning('Temporary Paystack verification failure during webhook delivery.', [
                'reference' => $reference,
                'upstream_status' => $e->httpStatus,
            ]);

            // Return 503 so Paystack retries webhook delivery when upstream API recovers.
            return response()->json([
                'success' => false,
                'message' => 'Temporary payment verification failure. Please retry.',
            ], 503);
        }

        $this->markEvent(
            $webhookRecord,
            PaystackWebhookEvent::STATUS_PROCESSED,
            $result['already_settled'] ? 'already_settled' : 'settled',
            $result['deposit']->id,
        );

        return response()->json([
            'success' => true,
            'message' => $result['already_settled']
                ? 'Webhook already processed.'
                : 'Webhook processed and wallet settled.',
            'data' => [
                'processed' => true,
                'settled' => $result['settled'],
                'already_settled' => $result['already_settled'],
                'reference' => $result['payment']->reference,
                'payment_status' => $result['payment']->status,
                'deposit_status' => $result['deposit']->status,
            ],
        ], 200);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function handleDvaOrIdentificationEvent(
        PaystackWebhookEvent $webhookRecord,
        string $event,
        array $data,
    ): JsonResponse {
        try {
            $responseData = match ($event) {
                'dedicatedaccount.assign.success' => (function () use ($data): array {
                    $res = $this->virtualAccountService->handleAssignmentSuccess($data);

                    return [
                        'event' => 'dedicatedaccount.assign.success',
                        'processed' => true,
                        'assignment_status' => $res['virtual_account']->status,
                        'account_number' => $res['virtual_account']->account_number,
                        'bank_name' => $res['virtual_account']->bank_name,
                    ];
                })(),
                'dedicatedaccount.assign.failed' => (function () use ($data): array {
                    $user = $this->virtualAccountService->handleAssignmentFailed($data);

                    return [
                        'event' => 'dedicatedaccount.assign.failed',
                        'processed' => true,
                        'assignment_status' => $user->paystack_dva_status,
                    ];
                })(),
                'customeridentification.success' => (function () use ($data): array {
                    $user = $this->virtualAccountService->handleCustomerIdentification($data, true);

                    return [
                        'event' => 'customeridentification.success',
                        'processed' => true,
                        'identified' => true,
                        'customer_code' => $user->paystack_customer_code,
                    ];
                })(),
                'customeridentification.failed' => (function () use ($data): array {
                    $user = $this->virtualAccountService->handleCustomerIdentification($data, false);

                    return [
                        'event' => 'customeridentification.failed',
                        'processed' => true,
                        'identified' => false,
                        'assignment_status' => $user->paystack_dva_status,
                    ];
                })(),
            };
        } catch (WalletSettlementException $e) {
            if ($e->reasonCode === 'customer_not_found') {
                $this->markEvent($webhookRecord, PaystackWebhookEvent::STATUS_IGNORED, $e->reasonCode);

                return response()->json([
                    'success' => true,
                    'message' => 'Webhook received; customer not recognized.',
                    'data' => [
                        'event' => $event,
                        'processed' => false,
                        'reason' => $e->reasonCode,
                    ],
                ], 200);
            }

            $this->markEvent($webhookRecord, PaystackWebhookEvent::STATUS_REJECTED, $e->reasonCode);

            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        }

        $this->markEvent($webhookRecord, PaystackWebhookEvent::STATUS_PROCESSED, 'processed');

        return response()->json([
            'success' => true,
            'message' => 'Paystack event processed.',
            'data' => $responseData,
        ], 200);
    }

    private function isDuplicateEventHashException(QueryException $e): bool
    {
        $sqlState = (string) ($e->errorInfo[0] ?? $e->getCode());
        if (! in_array($sqlState, ['23000', '23505'], true)) {
            return false;
        }

        $driverCode = $e->errorInfo[1] ?? null;
        if ($sqlState === '23000' && $driverCode !== null && ! in_array((int) $driverCode, [1062, 19, 2067], true)) {
            return false;
        }

        $message = strtolower($e->getMessage());

        return str_contains($message, 'event_hash')
            || str_contains($message, 'paystack_webhook_events_event_hash_unique');
    }

    private function markEvent(
        PaystackWebhookEvent $event,
        string $status,
        string $note,
        ?string $depositId = null,
    ): void {
        $event->status = $status;
        $event->note = substr($note, 0, 255);
        $event->deposit_id = $depositId;
        $event->processed_at = CarbonImmutable::now();
        $event->save();
    }
}
