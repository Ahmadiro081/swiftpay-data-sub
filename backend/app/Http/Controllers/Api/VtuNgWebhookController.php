<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Jobs\ProcessVtuNgWebhookJob;
use App\Services\Vtu\VtuNgWebhookService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use InvalidArgumentException;

class VtuNgWebhookController extends Controller
{
    public function __construct(
        private readonly VtuNgWebhookService $webhookService,
    ) {}

    public function handle(Request $request): JsonResponse
    {
        $rawPayload = $request->getContent();
        $signature = $request->header(VtuNgWebhookService::SIGNATURE_HEADER);

        // 1. Verify HMAC-SHA256 signature against exact raw body BEFORE parsing JSON or accessing DB.
        if (! $this->webhookService->isValidSignature($rawPayload, is_string($signature) ? $signature : null)) {
            Log::warning('Rejected VTU.ng webhook with missing or invalid signature.', [
                'ip' => $request->ip(),
            ]);

            return response()->json([
                'success' => false,
                'message' => 'Invalid webhook signature.',
            ], 401);
        }

        // 2. Decode raw JSON strictly after signature verification.
        $payload = json_decode($rawPayload, true);
        if (! is_array($payload)) {
            return response()->json([
                'success' => false,
                'message' => 'Invalid webhook JSON payload.',
            ], 400);
        }

        $headerEvent = $request->header(VtuNgWebhookService::EVENT_HEADER);
        $deliveryId = $request->header(VtuNgWebhookService::DELIVERY_HEADER);

        try {
            $parsed = $this->webhookService->parseVerifiedPayload(
                $payload,
                is_string($headerEvent) ? $headerEvent : null,
            );
        } catch (InvalidArgumentException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 400);
        }

        // 3. Acknowledge ping without any financial or order processing.
        if ($parsed['kind'] === 'ping') {
            return response()->json([
                'success' => true,
                'message' => 'Pong.',
                'data' => [
                    'event' => $parsed['event'],
                    'processed' => false,
                ],
            ], 200);
        }

        // 4. Ignore unsupported events safely.
        if ($parsed['kind'] === 'unsupported') {
            return response()->json([
                'success' => true,
                'message' => 'Webhook event ignored.',
                'data' => [
                    'event' => $parsed['event'],
                    'processed' => false,
                ],
            ], 200);
        }

        // 5. Durable deduplication before queuing/applying financial outcome.
        $registered = $this->webhookService->registerWebhookEvent(
            event: $parsed['event'],
            idempotencyKey: (string) $parsed['idempotency_key'],
            providerReference: $parsed['provider_reference'],
            deliveryId: is_string($deliveryId) ? $deliveryId : null,
        );

        if ($registered['duplicate']) {
            return response()->json([
                'success' => true,
                'message' => 'Webhook already processed.',
                'data' => [
                    'event' => $parsed['event'],
                    'duplicate' => true,
                    'processed' => false,
                ],
            ], 200);
        }

        // 6. Dispatch processing through the existing Laravel queue infrastructure.
        ProcessVtuNgWebhookJob::dispatch(
            event: $parsed['event'],
            mappedOutcome: (string) $parsed['mapped_outcome'],
            idempotencyKey: (string) $parsed['idempotency_key'],
            providerReference: $parsed['provider_reference'],
            message: $parsed['message'],
            webhookEventId: $registered['webhook_event']?->id,
        );

        return response()->json([
            'success' => true,
            'message' => 'Webhook accepted.',
            'data' => [
                'event' => $parsed['event'],
                'duplicate' => false,
                'queued' => true,
            ],
        ], 200);
    }
}
