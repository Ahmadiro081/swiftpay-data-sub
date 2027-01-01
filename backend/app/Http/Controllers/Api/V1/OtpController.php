<?php

namespace App\Http\Controllers\Api\V1;

use App\Exceptions\OtpException;
use App\Http\Controllers\Controller;
use App\Http\Requests\RequestOtpRequest;
use App\Http\Requests\VerifyOtpRequest;
use App\Models\NotificationOutbox;
use App\Services\Notifications\OtpService;
use Illuminate\Http\JsonResponse;

class OtpController extends Controller
{
    public function __construct(
        private readonly OtpService $otpService,
    ) {}

    /**
     * Request an OTP for the authenticated user's own registered SMS or email destination.
     * Never exposes the OTP value or upstream provider internals.
     */
    public function request(RequestOtpRequest $request): JsonResponse
    {
        try {
            $result = $this->otpService->requestOtp(
                user: $request->user(),
                channel: (string) $request->validated('channel'),
                purpose: (string) $request->validated('purpose'),
                ipAddress: $request->ip(),
                userAgent: $request->userAgent(),
            );
        } catch (OtpException $e) {
            $response = response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);

            if ($e->retryAfterSeconds !== null) {
                $response->header('Retry-After', (string) $e->retryAfterSeconds);
            }

            return $response;
        }

        if (($result['delivery_status'] ?? null) === NotificationOutbox::STATUS_FAILED) {
            return response()->json([
                'success' => false,
                'message' => 'Verification code delivery is temporarily unavailable. Please try again later or contact support.',
                'reason' => 'otp_delivery_failed',
            ], 503);
        }

        return response()->json([
            'success' => true,
            'message' => 'If your selected contact channel is eligible, a verification code has been queued for delivery.',
            'data' => [
                'channel' => $result['channel'],
                'purpose' => $result['purpose'],
                'destination_masked' => $result['destination_masked'],
                'expires_in_seconds' => $result['expires_in_seconds'],
                'resend_cooldown_seconds' => $result['resend_cooldown_seconds'],
                'delivery_status' => $result['delivery_status'] ?? NotificationOutbox::STATUS_PENDING,
            ],
        ], 202);
    }

    /**
     * Verify a single-use OTP for the authenticated user.
     * Returns uniform generic error responses on invalid/expired/exhausted challenges.
     */
    public function verify(VerifyOtpRequest $request): JsonResponse
    {
        try {
            $result = $this->otpService->verifyOtp(
                user: $request->user(),
                channel: (string) $request->validated('channel'),
                purpose: (string) $request->validated('purpose'),
                code: (string) $request->validated('code'),
            );
        } catch (OtpException $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
                'reason' => $e->reasonCode,
            ], $e->httpStatus);
        }

        return response()->json([
            'success' => true,
            'message' => 'Verification completed successfully.',
            'data' => [
                'verified' => $result['verified'],
                'channel' => $result['channel'],
                'purpose' => $result['purpose'],
                'verified_at' => $result['verified_at'],
                'account_status' => $result['account_status'],
                'email_verified' => $result['email_verified'],
            ],
        ]);
    }
}
