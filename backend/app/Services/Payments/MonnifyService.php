<?php

namespace App\Services\Payments;

use App\Exceptions\PaymentGatewayException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;
use InvalidArgumentException;

class MonnifyService
{
    private readonly string $environment;
    private readonly string $baseUrl;
    private readonly string $apiKey;
    private readonly string $secretKey;
    private readonly string $contractCode;
    /**
     * @var list<string>
     */
    private readonly array $preferredBanks;
    private readonly string $currency;
    private readonly int $timeout;

    /**
     * @param  array<string, mixed>|null  $config
     */
    public function __construct(?array $config = null)
    {
        $resolved = $config ?? (array) config('services.monnify', []);

        $env = strtolower(trim((string) ($resolved['environment'] ?? 'sandbox')));
        $this->environment = $env !== '' ? $env : 'sandbox';
        $this->baseUrl = rtrim((string) ($resolved['base_url'] ?? 'https://sandbox.monnify.com'), '/');
        $this->apiKey = trim((string) ($resolved['api_key'] ?? ''));
        $this->secretKey = trim((string) ($resolved['secret_key'] ?? ''));
        $this->contractCode = trim((string) ($resolved['contract_code'] ?? ''));

        $rawBanks = $resolved['preferred_banks'] ?? '035,232';
        if (is_string($rawBanks)) {
            $banks = array_values(array_filter(array_map('trim', explode(',', $rawBanks)), fn (string $v) => $v !== ''));
        } elseif (is_array($rawBanks)) {
            $banks = array_values(array_filter(array_map(fn ($v) => trim((string) $v), $rawBanks), fn (string $v) => $v !== ''));
        } else {
            $banks = ['035', '232'];
        }
        $this->preferredBanks = $banks !== [] ? $banks : ['035', '232'];

        $currency = strtoupper(trim((string) ($resolved['currency'] ?? 'NGN')));
        $this->currency = $currency !== '' ? $currency : 'NGN';
        $this->timeout = max(1, (int) ($resolved['timeout'] ?? 15));
    }

    public function environment(): string
    {
        return $this->environment;
    }

    /**
     * @return list<string>
     */
    public function missingConfigKeys(): array
    {
        $missing = [];
        if ($this->apiKey === '') {
            $missing[] = 'MONNIFY_API_KEY';
        }
        if ($this->secretKey === '') {
            $missing[] = 'MONNIFY_SECRET_KEY';
        }
        if ($this->contractCode === '') {
            $missing[] = 'MONNIFY_CONTRACT_CODE';
        }

        return $missing;
    }

    public function isConfigured(): bool
    {
        if ($this->missingConfigKeys() !== []) {
            return false;
        }

        if (! str_starts_with(strtolower($this->baseUrl), 'https://')) {
            return false;
        }

        if ($this->environment === 'sandbox' && str_contains(strtolower($this->baseUrl), 'api.monnify.com')) {
            return false;
        }

        if ($this->environment === 'live' && ! app()->environment('production')) {
            return false;
        }

        return true;
    }

    public function isValidWebhookSignature(string $rawPayload, ?string $signatureHeader): bool
    {
        if ($this->secretKey === '' || $signatureHeader === null) {
            return false;
        }

        $received = strtolower(trim($signatureHeader));
        if (preg_match('/^[0-9a-f]{128}$/', $received) !== 1) {
            return false;
        }

        $expected = hash_hmac('sha512', $rawPayload, $this->secretKey);

        return hash_equals($expected, $received);
    }

    /**
     * Reserve a dedicated virtual bank account for a customer via Monnify API v2.
     *
     * @return array{
     *     account_reference: string,
     *     account_name: string,
     *     account_number: string,
     *     bank_name: string,
     *     bank_code: string|null,
     *     currency: string,
     *     raw: array<string, mixed>
     * }
     */
    public function reserveVirtualAccount(
        string $accountReference,
        string $accountName,
        string $customerEmail,
    ): array {
        $accountReference = trim($accountReference);
        $accountName = trim($accountName);
        $customerEmail = trim($customerEmail);

        if ($accountReference === '' || $accountName === '' || $customerEmail === '') {
            throw new InvalidArgumentException('Account reference, account name, and customer email are required.');
        }

        $accessToken = $this->authenticate();

        $payload = [
            'accountReference' => $accountReference,
            'accountName' => $accountName,
            'currencyCode' => $this->currency,
            'contractCode' => $this->contractCode,
            'customerEmail' => $customerEmail,
            'customerName' => $accountName,
            'getAllAvailableBanks' => false,
            'preferredBanks' => $this->preferredBanks,
        ];

        $body = $this->sendJsonRequest(
            method: 'post',
            path: '/api/v2/bank-transfer/reserved-accounts',
            token: $accessToken,
            payload: $payload,
            errorContext: 'reserve virtual account',
        );

        $responseBody = $body['responseBody'] ?? null;
        if (! is_array($responseBody)) {
            throw new PaymentGatewayException('Monnify returned an invalid reserved account payload.');
        }

        $accounts = $responseBody['accounts'] ?? null;
        $primary = is_array($accounts) && isset($accounts[0]) && is_array($accounts[0])
            ? $accounts[0]
            : $responseBody;

        $accountNumber = trim((string) ($primary['accountNumber'] ?? ''));
        $bankName = trim((string) ($primary['bankName'] ?? ''));
        $bankCode = isset($primary['bankCode']) ? trim((string) $primary['bankCode']) : null;
        $resolvedName = trim((string) ($primary['accountName'] ?? $responseBody['accountName'] ?? $accountName));
        $resolvedRef = trim((string) ($responseBody['accountReference'] ?? $accountReference));

        if ($accountNumber === '' || $bankName === '' || $resolvedRef === '') {
            throw new PaymentGatewayException('Monnify reserved account response is missing account details.');
        }

        return [
            'account_reference' => $resolvedRef,
            'account_name' => $resolvedName,
            'account_number' => $accountNumber,
            'bank_name' => $bankName,
            'bank_code' => $bankCode !== '' ? $bankCode : null,
            'currency' => strtoupper(trim((string) ($responseBody['currencyCode'] ?? $this->currency))),
            'raw' => [
                'accountReference' => $resolvedRef,
                'bankName' => $bankName,
                'bankCode' => $bankCode,
                'reservationReference' => $responseBody['reservationReference'] ?? null,
                'status' => $responseBody['status'] ?? 'ACTIVE',
            ],
        ];
    }

    /**
     * Re-verify a Monnify transaction server-side by transactionReference.
     *
     * @return array{
     *     transaction_reference: string,
     *     payment_reference: string|null,
     *     payment_status: string,
     *     amount_kobo: int,
     *     fee_kobo: int,
     *     currency: string,
     *     paid_on: string|null,
     *     account_reference: string|null,
     *     raw: array<string, mixed>
     * }
     */
    public function verifyTransaction(string $transactionReference): array
    {
        $transactionReference = trim($transactionReference);
        if ($transactionReference === '') {
            throw new InvalidArgumentException('Monnify transaction reference is required.');
        }

        $accessToken = $this->authenticate();
        $encodedRef = rawurlencode($transactionReference);

        $body = $this->sendJsonRequest(
            method: 'get',
            path: "/api/v2/transactions/{$encodedRef}",
            token: $accessToken,
            payload: [],
            errorContext: 'verify transaction',
        );

        $responseBody = $body['responseBody'] ?? null;
        if (! is_array($responseBody)) {
            throw new PaymentGatewayException('Monnify returned an invalid transaction verification payload.');
        }

        $resolvedTxRef = trim((string) ($responseBody['transactionReference'] ?? ''));
        $paymentStatus = strtoupper(trim((string) ($responseBody['paymentStatus'] ?? '')));
        $currency = strtoupper(trim((string) ($responseBody['currencyCode'] ?? $this->currency)));
        $amountPaid = $responseBody['amountPaid'] ?? $responseBody['amount'] ?? null;
        $amountKobo = $this->decimalToKobo($amountPaid);
        $settlementKobo = isset($responseBody['settlementAmount'])
            ? $this->decimalToKobo($responseBody['settlementAmount'])
            : $amountKobo;
        $feeKobo = max(0, $amountKobo - $settlementKobo);

        $product = is_array($responseBody['product'] ?? null) ? $responseBody['product'] : [];
        $accountReference = isset($product['reference']) ? trim((string) $product['reference']) : null;

        if ($resolvedTxRef === '' || $paymentStatus === '') {
            throw new PaymentGatewayException('Monnify verification payload is missing transaction status.');
        }

        return [
            'transaction_reference' => $resolvedTxRef,
            'payment_reference' => isset($responseBody['paymentReference']) ? trim((string) $responseBody['paymentReference']) : null,
            'payment_status' => $paymentStatus,
            'amount_kobo' => $amountKobo,
            'fee_kobo' => $feeKobo,
            'currency' => $currency !== '' ? $currency : $this->currency,
            'paid_on' => isset($responseBody['paidOn']) ? trim((string) $responseBody['paidOn']) : null,
            'account_reference' => $accountReference !== '' ? $accountReference : null,
            'raw' => [
                'transactionReference' => $resolvedTxRef,
                'paymentReference' => $responseBody['paymentReference'] ?? null,
                'paymentStatus' => $paymentStatus,
                'paymentMethod' => $responseBody['paymentMethod'] ?? 'ACCOUNT_TRANSFER',
                'currencyCode' => $currency,
                'amountPaid' => $amountPaid,
                'paidOn' => $responseBody['paidOn'] ?? null,
                'accountReference' => $accountReference,
            ],
        ];
    }

    private function authenticate(): string
    {
        $this->assertReady();

        try {
            $response = $this->httpClient()
                ->withBasicAuth($this->apiKey, $this->secretKey)
                ->post($this->baseUrl . '/api/v1/auth/login');
        } catch (ConnectionException $e) {
            throw new PaymentGatewayException('Unable to reach Monnify authentication service.', null, $e);
        }

        if ($response->failed()) {
            throw new PaymentGatewayException(
                'Monnify authentication request failed.',
                $response->status(),
            );
        }

        $body = $response->json();
        $token = is_array($body) && is_array($body['responseBody'] ?? null)
            ? trim((string) ($body['responseBody']['accessToken'] ?? ''))
            : '';

        if ($token === '') {
            throw new PaymentGatewayException('Monnify authentication did not return an access token.', $response->status());
        }

        return $token;
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed>
     */
    private function sendJsonRequest(
        string $method,
        string $path,
        string $token,
        array $payload,
        string $errorContext,
    ): array {
        $this->assertReady();

        try {
            $client = $this->httpClient()->withToken($token);
            $url = $this->baseUrl . $path;
            $response = $method === 'post' ? $client->post($url, $payload) : $client->get($url);
        } catch (ConnectionException $e) {
            throw new PaymentGatewayException("Unable to reach Monnify to {$errorContext}.", null, $e);
        }

        if ($response->failed()) {
            $body = $response->json();
            $message = is_array($body) && isset($body['responseMessage']) && is_string($body['responseMessage'])
                ? $body['responseMessage']
                : "Monnify {$errorContext} request failed.";

            throw new PaymentGatewayException($message, $response->status());
        }

        $body = $response->json();
        if (! is_array($body) || ($body['requestSuccessful'] ?? false) !== true) {
            $message = is_array($body) && isset($body['responseMessage']) && is_string($body['responseMessage'])
                ? $body['responseMessage']
                : "Monnify returned an unsuccessful response while trying to {$errorContext}.";

            throw new PaymentGatewayException($message, $response->status());
        }

        return $body;
    }

    private function assertReady(): void
    {
        if (! $this->isConfigured()) {
            throw new PaymentGatewayException(
                'Monnify sandbox configuration is incomplete or invalid for this environment.',
            );
        }
    }

    private function httpClient(): PendingRequest
    {
        return Http::acceptJson()
            ->asJson()
            ->timeout($this->timeout)
            ->connectTimeout(min(5, $this->timeout));
    }

    private function decimalToKobo(mixed $value): int
    {
        if (is_int($value)) {
            return max(0, $value * 100);
        }

        $raw = trim((string) $value);
        if ($raw === '' || preg_match('/^\d+(?:\.\d+)?$/', $raw) !== 1) {
            return 0;
        }

        [$whole, $fraction] = array_pad(explode('.', $raw, 2), 2, '0');
        $fractionPadded = str_pad(substr($fraction, 0, 2), 2, '0');

        return ((int) $whole * 100) + (int) $fractionPadded;
    }
}
