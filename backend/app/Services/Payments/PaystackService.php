<?php

namespace App\Services\Payments;

use App\Contracts\Integrations\PaymentGatewayInterface;
use App\Exceptions\PaymentGatewayException;
use App\Models\Payment;
use App\Services\Operations\PerformanceMonitoringService;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;
use InvalidArgumentException;
use Psr\Http\Message\RequestInterface;
use Psr\Http\Message\ResponseInterface;
use Throwable;

class PaystackService implements PaymentGatewayInterface
{
    private readonly string $baseUrl;
    private readonly string $secretKey;
    private readonly string $webhookSecret;
    private readonly string $currency;
    private readonly ?string $defaultCallbackUrl;
    private readonly int $timeout;
    private readonly string $dvaPreferredBank;
    private readonly string $dvaCountry;
    private readonly bool $dvaRequireIdentity;

    /**
     * @param  array<string, mixed>|null  $config
     */
    public function __construct(?array $config = null)
    {
        $resolved = $config ?? (array) config('services.paystack', []);

        $this->baseUrl = rtrim((string) ($resolved['base_url'] ?? 'https://api.paystack.co'), '/');
        $this->secretKey = trim((string) ($resolved['secret_key'] ?? ''));

        $explicitWebhookSecret = trim((string) ($resolved['webhook_secret'] ?? ''));
        $this->webhookSecret = $explicitWebhookSecret !== '' ? $explicitWebhookSecret : $this->secretKey;

        $currency = strtoupper(trim((string) ($resolved['currency'] ?? 'NGN')));
        $this->currency = $currency !== '' ? $currency : 'NGN';

        $callback = isset($resolved['callback_url']) ? trim((string) $resolved['callback_url']) : '';
        $this->defaultCallbackUrl = $callback !== '' ? $callback : null;

        $this->timeout = max(1, (int) ($resolved['timeout'] ?? 15));

        $preferredBank = trim((string) ($resolved['dva_preferred_bank'] ?? 'test-bank'));
        $this->dvaPreferredBank = $preferredBank !== '' ? $preferredBank : 'test-bank';

        $country = strtoupper(trim((string) ($resolved['dva_country'] ?? 'NG')));
        $this->dvaCountry = $country !== '' ? $country : 'NG';

        $this->dvaRequireIdentity = (bool) ($resolved['dva_require_identity'] ?? false);
    }

    public function gatewayName(): string
    {
        return Payment::GATEWAY_PAYSTACK;
    }

    public function isConfigured(): bool
    {
        return $this->secretKey !== '';
    }

    public function dvaEnvironment(): string
    {
        if ($this->secretKey === '') {
            return 'unconfigured';
        }

        return str_starts_with($this->secretKey, 'sk_live_') ? 'live' : 'test';
    }

    public function dvaPreferredBank(): string
    {
        return $this->dvaPreferredBank;
    }

    public function dvaCountry(): string
    {
        return $this->dvaCountry;
    }

    public function requiresDvaIdentity(): bool
    {
        return $this->dvaRequireIdentity;
    }

    /**
     * @param  array<string, mixed>  $metadata
     * @return array{reference: string, authorization_url: string, access_code: string, raw: array<string, mixed>}
     */
    public function initializeTransaction(
        string $email,
        int $amountKobo,
        string $reference,
        array $metadata = [],
        ?string $callbackUrl = null,
    ): array {
        $email = trim($email);
        $reference = trim($reference);

        if ($email === '') {
            throw new InvalidArgumentException('Customer email is required to initialize a Paystack transaction.');
        }

        if ($amountKobo <= 0) {
            throw new InvalidArgumentException('Transaction amount in kobo must be greater than zero.');
        }

        if ($reference === '') {
            throw new InvalidArgumentException('Transaction reference is required.');
        }

        $payload = [
            'email' => $email,
            'amount' => $amountKobo,
            'reference' => $reference,
            'currency' => $this->currency,
        ];

        $resolvedCallback = $callbackUrl !== null ? trim($callbackUrl) : $this->defaultCallbackUrl;
        if ($resolvedCallback !== null && $resolvedCallback !== '') {
            $payload['callback_url'] = $resolvedCallback;
        }

        if ($metadata !== []) {
            $payload['metadata'] = $metadata;
        }

        try {
            $response = $this->httpClient()->post('/transaction/initialize', $payload);
        } catch (ConnectionException $e) {
            throw new PaymentGatewayException('Unable to reach Paystack to initialize payment.', null, $e);
        }

        $body = $response->json();
        if (! $response->successful() || ! is_array($body) || ($body['status'] ?? false) !== true) {
            $message = is_array($body) && is_string($body['message'] ?? null) && $body['message'] !== ''
                ? $body['message']
                : 'Paystack transaction initialization failed.';

            throw new PaymentGatewayException($message, $response->status());
        }

        $data = $body['data'] ?? null;
        if (
            ! is_array($data)
            || ! is_string($data['authorization_url'] ?? null) || $data['authorization_url'] === ''
            || ! is_string($data['access_code'] ?? null) || $data['access_code'] === ''
            || ! is_string($data['reference'] ?? null) || $data['reference'] === ''
        ) {
            throw new PaymentGatewayException('Paystack returned an incomplete initialization payload.', $response->status());
        }

        return [
            'reference' => $data['reference'],
            'authorization_url' => $data['authorization_url'],
            'access_code' => $data['access_code'],
            'raw' => $body,
        ];
    }

    /**
     * @return array{
     *     reference: string,
     *     status: string,
     *     amount_kobo: int,
     *     currency: string,
     *     channel: ?string,
     *     gateway_response: ?string,
     *     paid_at: ?string,
     *     customer_email: ?string,
     *     raw: array<string, mixed>
     * }
     */
    public function verifyTransaction(string $reference): array
    {
        $reference = trim($reference);

        if ($reference === '') {
            throw new InvalidArgumentException('Transaction reference is required for verification.');
        }

        try {
            $response = $this->httpClient()->get('/transaction/verify/' . rawurlencode($reference));
        } catch (ConnectionException $e) {
            throw new PaymentGatewayException('Unable to reach Paystack to verify payment.', null, $e);
        }

        $body = $response->json();
        if (! $response->successful() || ! is_array($body) || ($body['status'] ?? false) !== true) {
            $message = is_array($body) && is_string($body['message'] ?? null) && $body['message'] !== ''
                ? $body['message']
                : 'Paystack transaction verification failed.';

            throw new PaymentGatewayException($message, $response->status());
        }

        $data = $body['data'] ?? null;
        if (! is_array($data)) {
            throw new PaymentGatewayException('Paystack returned an invalid verification payload.', $response->status());
        }

        return [
            'reference' => (string) ($data['reference'] ?? ''),
            'status' => strtolower((string) ($data['status'] ?? '')),
            'amount_kobo' => isset($data['amount']) ? (int) $data['amount'] : 0,
            'currency' => strtoupper((string) ($data['currency'] ?? '')),
            'channel' => isset($data['channel']) && $data['channel'] !== '' ? (string) $data['channel'] : null,
            'gateway_response' => isset($data['gateway_response']) && $data['gateway_response'] !== '' ? (string) $data['gateway_response'] : null,
            'paid_at' => isset($data['paid_at']) && $data['paid_at'] !== '' ? (string) $data['paid_at'] : null,
            'customer_email' => is_array($data['customer'] ?? null) && is_string($data['customer']['email'] ?? null)
                ? $data['customer']['email']
                : null,
            'raw' => $body,
        ];
    }

    public function isValidWebhookSignature(string $rawPayload, ?string $signature): bool
    {
        if ($this->webhookSecret === '' || $signature === null) {
            return false;
        }

        $normalizedSignature = strtolower(trim($signature));
        if ($normalizedSignature === '') {
            return false;
        }

        $expected = hash_hmac('sha512', $rawPayload, $this->webhookSecret);

        return hash_equals($expected, $normalizedSignature);
    }

    /**
     * Extract strictly non-sensitive Paystack fields needed for reconciliation and audit.
     * Excludes reusable authorization codes, customer PII, IP addresses, and arbitrary metadata.
     *
     * @param  array<string, mixed>  $rawPayload
     * @return array<string, mixed>
     */
    public static function sanitizeGatewayPayload(array $rawPayload): array
    {
        $sanitized = [];

        if (isset($rawPayload['status']) && is_bool($rawPayload['status'])) {
            $sanitized['status'] = $rawPayload['status'];
        }

        if (isset($rawPayload['message']) && is_string($rawPayload['message'])) {
            $sanitized['message'] = substr(trim($rawPayload['message']), 0, 200);
        }

        $sourceData = is_array($rawPayload['data'] ?? null) ? $rawPayload['data'] : $rawPayload;
        $allowedDataKeys = [
            'id',
            'domain',
            'status',
            'reference',
            'amount',
            'currency',
            'channel',
            'gateway_response',
            'paid_at',
            'created_at',
            'fees',
        ];

        $cleanData = [];
        foreach ($allowedDataKeys as $key) {
            if (array_key_exists($key, $sourceData) && (is_scalar($sourceData[$key]) || $sourceData[$key] === null)) {
                $cleanData[$key] = $sourceData[$key];
            }
        }

        if ($cleanData !== []) {
            $sanitized['data'] = $cleanData;
        }

        return $sanitized;
    }

    /**
     * Create or update a Paystack customer record.
     *
     * @return array{customer_code: string, email: string, identified: bool, raw: array<string, mixed>}
     */
    public function createOrFetchCustomer(
        string $email,
        string $firstName,
        string $lastName,
        string $phone,
    ): array {
        $email = trim($email);
        $firstName = trim($firstName);
        $lastName = trim($lastName);
        $phone = trim($phone);

        if ($email === '' || $firstName === '' || $lastName === '') {
            throw new InvalidArgumentException('Email, first name, and last name are required to create a Paystack customer.');
        }

        $payload = [
            'email' => $email,
            'first_name' => $firstName,
            'last_name' => $lastName,
        ];
        if ($phone !== '') {
            $payload['phone'] = $phone;
        }

        try {
            $response = $this->httpClient()->post('/customer', $payload);
        } catch (ConnectionException $e) {
            throw new PaymentGatewayException('Unable to reach Paystack to create customer.', null, $e);
        }

        $body = $response->json();
        if (! $response->successful() || ! is_array($body) || ($body['status'] ?? false) !== true) {
            $message = is_array($body) && is_string($body['message'] ?? null) && $body['message'] !== ''
                ? $body['message']
                : 'Paystack customer creation failed.';

            throw new PaymentGatewayException($message, $response->status());
        }

        $data = $body['data'] ?? null;
        if (! is_array($data) || ! is_string($data['customer_code'] ?? null) || $data['customer_code'] === '') {
            throw new PaymentGatewayException('Paystack returned an incomplete customer payload.', $response->status());
        }

        return [
            'customer_code' => trim($data['customer_code']),
            'email' => (string) ($data['email'] ?? $email),
            'identified' => (bool) ($data['identified'] ?? false),
            'raw' => $body,
        ];
    }

    /**
     * Retrieve a Paystack customer by email or customer_code.
     *
     * @return array{customer_code: string, email: string, identified: bool, raw: array<string, mixed>}
     */
    public function fetchCustomer(string $emailOrCode): array
    {
        $emailOrCode = trim($emailOrCode);
        if ($emailOrCode === '') {
            throw new InvalidArgumentException('Customer email or code is required.');
        }

        try {
            $response = $this->httpClient()->get('/customer/' . rawurlencode($emailOrCode));
        } catch (ConnectionException $e) {
            throw new PaymentGatewayException('Unable to reach Paystack to fetch customer.', null, $e);
        }

        $body = $response->json();
        if (! $response->successful() || ! is_array($body) || ($body['status'] ?? false) !== true) {
            $message = is_array($body) && is_string($body['message'] ?? null) && $body['message'] !== ''
                ? $body['message']
                : 'Paystack customer lookup failed.';

            throw new PaymentGatewayException($message, $response->status());
        }

        $data = $body['data'] ?? null;
        if (! is_array($data) || ! is_string($data['customer_code'] ?? null) || $data['customer_code'] === '') {
            throw new PaymentGatewayException('Paystack returned an incomplete customer lookup payload.', $response->status());
        }

        return [
            'customer_code' => trim($data['customer_code']),
            'email' => (string) ($data['email'] ?? ''),
            'identified' => (bool) ($data['identified'] ?? false),
            'raw' => $body,
        ];
    }

    /**
     * Validate a Nigerian customer's identity via Paystack Customer Identification API.
     *
     * @param  array<string, string>  $payload
     * @return array{accepted: bool, message: string}
     */
    public function validateCustomerIdentification(string $customerCode, array $payload): array
    {
        $customerCode = trim($customerCode);
        if ($customerCode === '') {
            throw new InvalidArgumentException('Paystack customer code is required for identification.');
        }

        try {
            $response = $this->httpClient()->post('/customer/' . rawurlencode($customerCode) . '/identification', $payload);
        } catch (ConnectionException $e) {
            throw new PaymentGatewayException('Unable to reach Paystack for customer identification.', null, $e);
        }

        $body = $response->json();
        if (! $response->successful() || ! is_array($body) || ($body['status'] ?? false) !== true) {
            $message = is_array($body) && is_string($body['message'] ?? null) && $body['message'] !== ''
                ? $body['message']
                : 'Paystack customer identification request failed.';

            throw new PaymentGatewayException($message, $response->status());
        }

        return [
            'accepted' => true,
            'message' => (string) ($body['message'] ?? 'Customer identification in progress.'),
        ];
    }

    /**
     * Request asynchronous Single-Step Dedicated Virtual Account assignment via POST /dedicated_account/assign.
     * Paystack returns an acknowledgement while the actual account details arrive via webhook.
     *
     * @param  array<string, mixed>  $payload
     * @return array{acknowledged: bool, message: string, raw: array<string, mixed>}
     */
    public function assignDedicatedAccount(array $payload): array
    {
        $required = ['email', 'first_name', 'last_name', 'phone', 'preferred_bank', 'country'];
        foreach ($required as $key) {
            if (! is_string($payload[$key] ?? null) || trim((string) $payload[$key]) === '') {
                throw new InvalidArgumentException("Missing required Paystack DVA field: {$key}.");
            }
        }

        try {
            $response = $this->httpClient()->post('/dedicated_account/assign', $payload);
        } catch (ConnectionException $e) {
            throw new PaymentGatewayException('Unable to reach Paystack to assign dedicated virtual account.', null, $e);
        }

        $body = $response->json();
        if (! $response->successful() || ! is_array($body) || ($body['status'] ?? false) !== true) {
            $message = is_array($body) && is_string($body['message'] ?? null) && $body['message'] !== ''
                ? $body['message']
                : 'Paystack dedicated virtual account assignment failed.';

            throw new PaymentGatewayException($message, $response->status());
        }

        return [
            'acknowledged' => true,
            'message' => (string) ($body['message'] ?? 'Assign dedicated account in progress'),
            'raw' => $body,
        ];
    }

    private function httpClient(): PendingRequest
    {
        if ($this->secretKey === '') {
            throw new PaymentGatewayException('Paystack secret key is not configured.');
        }

        return Http::baseUrl($this->baseUrl)
            ->withToken($this->secretKey)
            ->acceptJson()
            ->asJson()
            ->timeout($this->timeout)
            ->withMiddleware(static function (callable $handler): callable {
                return static function (RequestInterface $request, array $options) use ($handler) {
                    $startedAtNs = hrtime(true);

                    return $handler($request, $options)->then(
                        static function (ResponseInterface $response) use ($startedAtNs): ResponseInterface {
                            $durationMs = (int) round((hrtime(true) - $startedAtNs) / 1_000_000);
                            $failed = $response->getStatusCode() >= 500 || $response->getStatusCode() === 429;
                            try {
                                app(PerformanceMonitoringService::class)->recordExternalServiceCall('paystack', $durationMs, $failed);
                            } catch (Throwable) {
                            }

                            return $response;
                        },
                        static function (mixed $reason) use ($startedAtNs) {
                            $durationMs = (int) round((hrtime(true) - $startedAtNs) / 1_000_000);
                            try {
                                app(PerformanceMonitoringService::class)->recordExternalServiceCall('paystack', $durationMs, true);
                            } catch (Throwable) {
                            }

                            return \GuzzleHttp\Promise\Create::rejectionFor($reason);
                        }
                    );
                };
            });
    }
}
