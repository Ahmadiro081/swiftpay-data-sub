<?php

namespace App\Services\Notifications\Email;

use App\Contracts\Integrations\EmailNotificationProviderInterface;
use App\Exceptions\NotificationProviderException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;

class BrevoEmailNotificationProvider implements EmailNotificationProviderInterface
{
    private const DEFAULT_BASE_URL = 'https://api.brevo.com/v3';
    private const DEFAULT_FROM_ADDRESS = 'noreply@swiftpaydatasub.com.ng';
    private const DEFAULT_FROM_NAME = 'SWIFTPAY DATA SUB';

    private readonly string $apiKey;
    private readonly string $baseUrl;
    private readonly string $fromAddress;
    private readonly string $fromName;
    private readonly int $timeout;

    public function __construct(?array $config = null)
    {
        $resolved = $config ?? (array) config('services.email_notifications', []);
        $this->apiKey = trim((string) ($resolved['brevo_api_key'] ?? $resolved['api_key'] ?? ''));
        $rawBaseUrl = trim((string) ($resolved['brevo_base_url'] ?? self::DEFAULT_BASE_URL));
        $this->baseUrl = rtrim($rawBaseUrl !== '' ? $rawBaseUrl : self::DEFAULT_BASE_URL, '/');
        $rawFromAddress = trim((string) ($resolved['from_address'] ?? ''));
        $this->fromAddress = $rawFromAddress !== '' ? $rawFromAddress : self::DEFAULT_FROM_ADDRESS;
        $rawFromName = trim((string) ($resolved['from_name'] ?? ''));
        $this->fromName = $rawFromName !== '' ? $rawFromName : self::DEFAULT_FROM_NAME;
        $this->timeout = max(3, (int) ($resolved['timeout'] ?? 20));
    }

    public function providerName(): string
    {
        return 'brevo';
    }

    public function isConfigured(): bool
    {
        return $this->apiKey !== '' && filter_var($this->fromAddress, FILTER_VALIDATE_EMAIL) !== false;
    }

    public function send(
        string $recipientEmail,
        string $subject,
        string $textBody,
        ?string $htmlBody = null,
        array $options = [],
    ): array {
        if (! $this->isConfigured()) {
            throw new NotificationProviderException(
                'Brevo email credentials (BREVO_API_KEY and valid sender email) are not configured.',
                isRetryable: false,
                errorCode: 'email_provider_not_configured',
                httpStatus: 503,
            );
        }

        if (str_starts_with(strtolower($this->apiKey), 'xsmtpsib-')) {
            throw new NotificationProviderException(
                'BREVO_API_KEY uses an SMTP key (xsmtpsib-); a Brevo v3 REST API key (xkeysib-) is required.',
                isRetryable: false,
                errorCode: 'email_provider_misconfigured_key_type',
                httpStatus: 401,
            );
        }

        $cleanRecipient = trim($recipientEmail);
        if (filter_var($cleanRecipient, FILTER_VALIDATE_EMAIL) === false) {
            throw new NotificationProviderException(
                'Recipient email address is invalid.',
                isRetryable: false,
                errorCode: 'invalid_recipient_email',
                httpStatus: 422,
            );
        }

        try {
            $response = Http::acceptJson()
                ->asJson()
                ->withHeaders([
                    'api-key' => $this->apiKey,
                ])
                ->connectTimeout(5)
                ->timeout($this->timeout)
                ->post($this->baseUrl . '/smtp/email', [
                    'sender' => [
                        'name' => $this->fromName,
                        'email' => $this->fromAddress,
                    ],
                    'to' => [
                        ['email' => $cleanRecipient],
                    ],
                    'subject' => trim($subject),
                    'textContent' => $textBody,
                    'htmlContent' => $htmlBody ?? BrandedEmailTemplate::wrapPlainText($subject, $textBody),
                ]);
        } catch (ConnectionException $e) {
            throw new NotificationProviderException(
                'Unable to connect to Brevo API.',
                isRetryable: true,
                errorCode: 'email_network_error',
                httpStatus: 503,
                previous: $e,
            );
        }

        if ($response->failed()) {
            $status = $response->status();
            $retryable = $status >= 500 || $status === 429;

            throw new NotificationProviderException(
                $this->buildSafeRejectionMessage($status, $response->json()),
                isRetryable: $retryable,
                errorCode: 'brevo_api_error',
                httpStatus: $status,
            );
        }

        $body = $response->json();
        $messageId = is_array($body) && isset($body['messageId']) ? trim((string) $body['messageId']) : '';
        if ($messageId === '') {
            throw new NotificationProviderException(
                'Brevo API returned a malformed response.',
                isRetryable: true,
                errorCode: 'brevo_malformed_response',
                httpStatus: 502,
            );
        }

        return [
            'status' => self::OUTCOME_SENT,
            'outcome' => self::OUTCOME_SENT,
            'provider_name' => $this->providerName(),
            'provider_message_id' => $messageId,
            'message' => 'Email accepted by Brevo.',
        ];
    }

    private function buildSafeRejectionMessage(int $status, mixed $decodedBody): string
    {
        $code = null;
        $rawMessage = null;

        if (is_array($decodedBody)) {
            if (isset($decodedBody['code']) && is_scalar($decodedBody['code'])) {
                $candidateCode = preg_replace('/[^a-zA-Z0-9._-]/', '', trim((string) $decodedBody['code'])) ?? '';
                if ($candidateCode !== '') {
                    $code = substr($candidateCode, 0, 48);
                }
            }
            if (isset($decodedBody['message']) && is_scalar($decodedBody['message'])) {
                $rawMessage = trim((string) $decodedBody['message']);
            }
        }

        $prefix = $code !== null
            ? "Brevo API error (HTTP {$status}, {$code})"
            : "Brevo API error (HTTP {$status})";

        if ($rawMessage === null || $rawMessage === '') {
            return $prefix . ': Email delivery rejected.';
        }

        $sanitized = $this->sanitizeDiagnosticText($rawMessage);

        return substr($prefix . ': ' . $sanitized, 0, 220);
    }

    private function sanitizeDiagnosticText(string $value): string
    {
        $clean = trim($value);
        if ($this->apiKey !== '') {
            $clean = str_replace($this->apiKey, '[REDACTED_KEY]', $clean);
        }

        // Redact emails, Brevo/Resend/Stripe keys, Bearer tokens, and long token-like strings.
        $clean = preg_replace('/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/', '[REDACTED_EMAIL]', $clean) ?? $clean;
        $clean = preg_replace('/\b(?:xkeysib|xsmtpsib|re|sk_live|sk_test|pk_live|pk_test)[-_A-Za-z0-9]+\b/i', '[REDACTED_KEY]', $clean) ?? $clean;
        $clean = preg_replace('/Bearer\s+[A-Za-z0-9\-._~+\/=]+/i', 'Bearer [REDACTED]', $clean) ?? $clean;
        $clean = preg_replace('/api-key[:=\s]+[A-Za-z0-9\-._~+\/=]+/i', 'api-key: [REDACTED_KEY]', $clean) ?? $clean;
        $clean = preg_replace('/\b[A-Za-z0-9\-._]{28,}\b/', '[REDACTED_TOKEN]', $clean) ?? $clean;
        $clean = preg_replace('/\s+/', ' ', $clean) ?? $clean;

        return substr(trim($clean), 0, 160);
    }
}
