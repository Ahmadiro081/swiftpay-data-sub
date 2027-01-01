<?php

namespace App\Services\Vtu;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\VtuProviderException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * VTU.ng Partner API v1 adapter (https://developer.vtu.ng/docs).
 *
 * Defaults to sandbox (https://sandbox.vtu.ng/v1) and fails closed if credentials,
 * HTTPS, or sandbox/live environment invariants are invalid.
 */
class VtuNgProvider implements VtuProviderInterface
{
    public const ENV_SANDBOX = 'sandbox';
    public const ENV_PRODUCTION = 'production';

    private const SANDBOX_HOST = 'sandbox.vtu.ng';
    private const LIVE_HOST = 'api.vtu.ng';

    private const NETWORK_SLUGS = [
        'MTN' => 'mtn',
        'AIRTEL' => 'airtel',
        'GLO' => 'glo',
        '9MOBILE' => 't2mobile',
        'T2MOBILE' => 't2mobile',
    ];

    private readonly string $environment;
    private readonly string $baseUrl;
    private readonly string $apiKey;
    private readonly int $timeout;

    /**
     * @param  array<string, mixed>|null  $config
     */
    public function __construct(?array $config = null)
    {
        $resolved = $config ?? (array) config('services.vtu_ng', []);

        $environment = strtolower(trim((string) ($resolved['environment'] ?? self::ENV_SANDBOX)));
        $this->environment = $environment !== '' ? $environment : self::ENV_SANDBOX;

        $this->baseUrl = rtrim(trim((string) ($resolved['base_url'] ?? 'https://sandbox.vtu.ng/v1')), '/');
        $this->apiKey = trim((string) ($resolved['api_key'] ?? ''));
        $this->timeout = max(1, min(60, (int) ($resolved['timeout'] ?? 25)));
    }

    public function providerName(): string
    {
        return 'vtu_ng';
    }

    /**
     * Purchase airtime via POST /bills/airtime.
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    public function purchaseAirtime(
        string $network,
        string $phone,
        int $amountKobo,
        string $reference,
        array $options = [],
    ): array {
        $this->assertValidConfiguration();

        $networkSlug = $this->resolveNetworkSlug($network);
        $amountNgn = self::koboToNgnMajor($amountKobo);
        $idempotencyKey = $this->resolveProviderIdempotencyKey($reference, $options);

        try {
            $response = $this->httpClient()
                ->withHeaders(['Idempotency-Key' => $idempotencyKey])
                ->post('/bills/airtime', [
                    'network' => $networkSlug,
                    'phone' => trim($phone),
                    'amount' => $amountNgn,
                ]);
        } catch (ConnectionException $e) {
            throw new VtuProviderException(
                'VTU.ng airtime request timed out or could not connect.',
                isUncertain: true,
                httpStatus: 504,
                previous: $e,
            );
        }

        return $this->parseTransactionResponse($response, 'airtime');
    }

    /**
     * Purchase mobile data bundle via POST /bills/data.
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    public function purchaseData(
        string $network,
        string $phone,
        string $planCode,
        string $reference,
        array $options = [],
    ): array {
        $this->assertValidConfiguration();

        $networkSlug = $this->resolveNetworkSlug($network);
        $variationCode = trim($planCode);
        if ($variationCode === '') {
            throw new VtuProviderException('VTU.ng data variation_code is required.', isUncertain: false, httpStatus: 422);
        }

        $idempotencyKey = $this->resolveProviderIdempotencyKey($reference, $options);

        try {
            $response = $this->httpClient()
                ->withHeaders(['Idempotency-Key' => $idempotencyKey])
                ->post('/bills/data', [
                    'network' => $networkSlug,
                    'phone' => trim($phone),
                    'variation_code' => $variationCode,
                    'ported' => (bool) ($options['ported'] ?? false),
                ]);
        } catch (ConnectionException $e) {
            throw new VtuProviderException(
                'VTU.ng data purchase request timed out or could not connect.',
                isUncertain: true,
                httpStatus: 504,
                previous: $e,
            );
        }

        return $this->parseTransactionResponse($response, 'data');
    }

    /**
     * Fetch documented VTU.ng data plans catalog via GET /bills/data-plans?network={slug}.
     *
     * @return list<array{variation_code: string, name: string, amount_kobo: int, fixed_price: bool}>
     */
    public function fetchDataPlans(string $network): array
    {
        $this->assertValidConfiguration();

        $networkSlug = $this->resolveNetworkSlug($network);

        try {
            $response = $this->httpClient()->get('/bills/data-plans', [
                'network' => $networkSlug,
            ]);
        } catch (ConnectionException $e) {
            throw new VtuProviderException(
                'VTU.ng data plans catalog request timed out.',
                isUncertain: true,
                httpStatus: 504,
                previous: $e,
            );
        }

        $status = $response->status();
        if (! $response->successful()) {
            $this->throwForHttpError($response, $status, 'catalog');
        }

        $body = $response->json();
        if (! is_array($body) || ! is_array($body['data'] ?? null)) {
            throw new VtuProviderException(
                'VTU.ng returned a malformed data-plans catalog response.',
                isUncertain: true,
                httpStatus: $status,
            );
        }

        $plans = [];
        foreach ($body['data'] as $item) {
            if (! is_array($item)) {
                continue;
            }

            $code = trim((string) ($item['variation_code'] ?? ''));
            $name = trim((string) ($item['name'] ?? ''));
            $amountKobo = self::ngnMajorToKobo($item['amount'] ?? null);

            if ($code === '' || $name === '' || $amountKobo === null || $amountKobo <= 0) {
                continue;
            }

            $plans[] = [
                'variation_code' => $code,
                'name' => $name,
                'amount_kobo' => $amountKobo,
                'fixed_price' => (bool) ($item['fixed_price'] ?? true),
            ];
        }

        return $plans;
    }

    /**
     * Query transaction status via GET /transactions/{idempotency-key}?type=bill_payment.
     *
     * Environment-aware 404 handling:
     * - Sandbox: transactions are not persisted, so 404 MUST remain Pending/uncertain.
     * - Live (production): 404 means the transaction was not created and retrying with
     *   the SAME idempotency key (or refunding) is safe.
     *
     * @return array<string, mixed>
     */
    public function queryTransactionStatus(string $reference): array
    {
        $this->assertValidConfiguration();

        $cleanKey = trim($reference);
        if ($cleanKey === '') {
            throw new VtuProviderException('Provider idempotency key is required for status lookup.', isUncertain: true, httpStatus: 422);
        }

        try {
            $response = $this->httpClient()->get('/transactions/' . rawurlencode($cleanKey), [
                'type' => 'bill_payment',
            ]);
        } catch (ConnectionException $e) {
            throw new VtuProviderException(
                'VTU.ng transaction status lookup timed out.',
                isUncertain: true,
                httpStatus: 504,
                previous: $e,
            );
        }

        $status = $response->status();

        if ($status === 404) {
            if ($this->environment === self::ENV_SANDBOX) {
                return [
                    'status' => self::OUTCOME_PENDING,
                    'provider_reference' => null,
                    'message' => 'Sandbox transaction lookup returned 404 (sandbox transactions are not persisted; await webhook or final state).',
                ];
            }

            return [
                'status' => self::OUTCOME_FAILED,
                'provider_reference' => null,
                'message' => 'Transaction was not created at VTU.ng (HTTP 404 in live); safe to retry with the same idempotency key or refund.',
            ];
        }

        return $this->parseTransactionResponse($response, 'status_query');
    }

    /**
     * VTU.ng Partner API v1 wallet balance endpoint is not verified in the available documentation.
     * Fail closed rather than guessing an undocumented endpoint.
     */
    public function supportsBalanceEnquiry(): bool
    {
        return false;
    }

    public function getBalance(): ?array
    {
        return null;
    }

    /**
     * Convert internal integer kobo to NGN major units without IEEE-754 floating-point drift.
     * Returns int for exact whole Naira amounts (e.g. 100000 kobo -> 1000), or string with 2 decimals.
     */
    public static function koboToNgnMajor(int $amountKobo): int|string
    {
        if ($amountKobo <= 0) {
            throw new VtuProviderException('Amount in kobo must be greater than zero.', isUncertain: false, httpStatus: 422);
        }

        if ($amountKobo % 100 === 0) {
            return intdiv($amountKobo, 100);
        }

        return bcdiv((string) $amountKobo, '100', 2);
    }

    /**
     * Convert provider NGN major amount string/number into exact integer kobo via bcmath.
     */
    public static function ngnMajorToKobo(mixed $value): ?int
    {
        if (is_bool($value) || is_array($value) || is_object($value) || $value === null) {
            return null;
        }

        $str = is_int($value) ? (string) $value : (is_string($value) ? trim($value) : (is_float($value) ? sprintf('%.2F', $value) : ''));
        if (preg_match('/^\d+(?:\.\d{1,2})?$/', $str) !== 1) {
            return null;
        }

        $koboStr = bcmul($str, '100', 0);

        return bccomp($koboStr, '0', 0) > 0 ? (int) $koboStr : null;
    }

    /**
     * Validate HTTPS, credentials, and strict sandbox/production isolation.
     */
    private function assertValidConfiguration(): void
    {
        if (! in_array($this->environment, [self::ENV_SANDBOX, self::ENV_PRODUCTION], true)) {
            throw new VtuProviderException(
                'VTU.ng environment configuration is invalid.',
                isUncertain: false,
                httpStatus: 503,
            );
        }

        if ($this->baseUrl === '' || ! str_starts_with(strtolower($this->baseUrl), 'https://')) {
            throw new VtuProviderException(
                'VTU.ng base URL must be a valid HTTPS URL.',
                isUncertain: false,
                httpStatus: 503,
            );
        }

        if ($this->apiKey === '') {
            throw new VtuProviderException(
                'VTU.ng API key is not configured.',
                isUncertain: false,
                httpStatus: 503,
            );
        }

        $host = strtolower((string) parse_url($this->baseUrl, PHP_URL_HOST));
        $keyLower = strtolower($this->apiKey);

        if ($this->environment === self::ENV_SANDBOX) {
            if ($host !== self::SANDBOX_HOST || str_contains($host, self::LIVE_HOST)) {
                throw new VtuProviderException(
                    'VTU.ng sandbox environment must target sandbox.vtu.ng.',
                    isUncertain: false,
                    httpStatus: 503,
                );
            }

            if (str_starts_with($keyLower, 'vtu_sk_live_') || str_contains($keyLower, 'live_')) {
                throw new VtuProviderException(
                    'Live VTU.ng credentials cannot be used in sandbox environment.',
                    isUncertain: false,
                    httpStatus: 503,
                );
            }
        } else {
            if (str_contains($host, self::SANDBOX_HOST)) {
                throw new VtuProviderException(
                    'Production VTU.ng environment cannot target the sandbox URL.',
                    isUncertain: false,
                    httpStatus: 503,
                );
            }

            if (str_starts_with($keyLower, 'vtu_sk_test_') || str_contains($keyLower, 'sandbox')) {
                throw new VtuProviderException(
                    'Sandbox VTU.ng credentials cannot be paired with the live endpoint.',
                    isUncertain: false,
                    httpStatus: 503,
                );
            }
        }
    }

    private function httpClient(): PendingRequest
    {
        return Http::baseUrl($this->baseUrl)
            ->withToken($this->apiKey)
            ->acceptJson()
            ->asJson()
            ->timeout($this->timeout)
            ->connectTimeout(min(10, $this->timeout));
    }

    private function resolveNetworkSlug(string $network): string
    {
        $normalized = strtoupper(trim($network));

        if (! isset(self::NETWORK_SLUGS[$normalized])) {
            throw new VtuProviderException(
                'Unsupported VTU.ng network identifier.',
                isUncertain: false,
                httpStatus: 422,
            );
        }

        return self::NETWORK_SLUGS[$normalized];
    }

    /**
     * @param  array<string, mixed>  $options
     */
    private function resolveProviderIdempotencyKey(string $reference, array $options): string
    {
        $candidate = isset($options['provider_idempotency_key']) && is_string($options['provider_idempotency_key'])
            ? trim($options['provider_idempotency_key'])
            : '';

        if ($candidate !== '' && preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i', $candidate) === 1) {
            return strtolower($candidate);
        }

        // Deterministic UUID v4 fallback derived from the order reference so retries never mutate the key.
        $bytes = substr(hash('sha256', 'danmusa-vtung-idem:' . trim($reference), true), 0, 16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);

        return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
    }

    /**
     * @return array<string, mixed>
     */
    private function parseTransactionResponse(Response $response, string $operation, ?string $fallbackReference = null): array
    {
        $status = $response->status();
        if (! $response->successful()) {
            $this->throwForHttpError($response, $status, $operation, $fallbackReference);
        }

        $body = $response->json();
        if (! is_array($body) || ! is_array($body['transaction'] ?? null)) {
            // Malformed 2xx response must stay Pending/uncertain — never auto-refund!
            Log::warning('VTU.ng returned a malformed 2xx transaction payload; keeping pending.', [
                'operation' => $operation,
                'http_status' => $status,
            ]);

            return [
                'status' => self::OUTCOME_PENDING,
                'provider_reference' => $fallbackReference,
                'message' => 'VTU.ng returned an incomplete response; transaction remains pending confirmation.',
            ];
        }

        $tx = $body['transaction'];
        $providerRef = isset($tx['reference']) && is_string($tx['reference']) && trim($tx['reference']) !== ''
            ? trim($tx['reference'])
            : (isset($tx['id']) && is_string($tx['id']) && trim($tx['id']) !== '' ? trim($tx['id']) : $fallbackReference);

        $rawTxStatus = strtolower(trim((string) ($tx['status']['value'] ?? '')));
        $mappedStatus = match ($rawTxStatus) {
            'completed', 'successful', 'success', 'delivered' => self::OUTCOME_SUCCESS,
            'failed', 'refunded', 'reversed', 'cancelled', 'canceled', 'rejected' => self::OUTCOME_FAILED,
            'processing', 'pending', 'queued', 'initiated' => self::OUTCOME_PENDING,
            default => self::OUTCOME_PENDING,
        };

        $safeMessage = $this->sanitizeString(
            is_string($body['message'] ?? null) ? $body['message'] : null,
            match ($mappedStatus) {
                self::OUTCOME_SUCCESS => 'VTU.ng transaction completed.',
                self::OUTCOME_FAILED => 'VTU.ng confirmed transaction failure.',
                default => 'VTU.ng transaction is processing.',
            },
        );

        return [
            'status' => $mappedStatus,
            'provider_reference' => $providerRef,
            'message' => $safeMessage,
        ];
    }

    private function throwForHttpError(
        Response $response,
        int $status,
        string $operation,
        ?string $fallbackReference = null,
    ): never {
        $body = $response->json();
        $rawMessage = is_array($body) && is_string($body['message'] ?? null) ? $body['message'] : null;
        $isInsufficientFunds = $operation !== 'status_query' && $this->isProviderInsufficientFundsMessage($rawMessage);
        $safeMessage = $isInsufficientFunds
            ? 'Service is temporarily unavailable. Your wallet has been refunded.'
            : $this->sanitizeString($rawMessage, "VTU.ng request failed with HTTP {$status}.");

        $retryAfterHeader = $response->header('Retry-After');
        $retryAfter = is_numeric($retryAfterHeader) ? max(1, (int) $retryAfterHeader) : null;

        // 401/403 = credential/auth rejection (non-uncertain; never leaks API key).
        // 422 = validation/request rejection (non-uncertain; never auto-retried).
        // 400/402 with explicit merchant insufficient-balance message = non-uncertain (auto-refund).
        // 409, 429, 5xx = uncertain/transient (MUST NOT auto-refund).
        $isUncertain = match (true) {
            in_array($status, [401, 403, 422], true) => false,
            $isInsufficientFunds && in_array($status, [400, 402], true) => false,
            default => true,
        };

        Log::warning('VTU.ng HTTP error response.', [
            'operation' => $operation,
            'http_status' => $status,
            'uncertain' => $isUncertain,
            'insufficient_merchant_funds' => $isInsufficientFunds,
            'retry_after' => $retryAfter,
        ]);

        if ($status === 429 && $retryAfter !== null) {
            $safeMessage = "{$safeMessage} Retry after {$retryAfter}s.";
        }

        throw new VtuProviderException(
            message: $safeMessage,
            isUncertain: $isUncertain,
            httpStatus: $status,
            providerReference: $fallbackReference,
        );
    }

    private function isProviderInsufficientFundsMessage(?string $message): bool
    {
        if (! is_string($message) || trim($message) === '') {
            return false;
        }
        $lower = strtolower($message);

        return str_contains($lower, 'insufficient balance')
            || str_contains($lower, 'insufficient fund')
            || str_contains($lower, 'low balance')
            || str_contains($lower, 'wallet balance')
            || str_contains($lower, 'fund your wallet')
            || str_contains($lower, 'not enough balance');
    }

    private function sanitizeString(?string $input, string $fallback): string
    {
        if ($input === null || trim($input) === '') {
            return $fallback;
        }

        $clean = trim($input);
        if ($this->apiKey !== '') {
            $clean = str_replace($this->apiKey, '[REDACTED]', $clean);
        }
        $clean = preg_replace('/Bearer\s+[A-Za-z0-9\-._~+\/=]+/i', 'Bearer [REDACTED]', $clean) ?? $clean;
        $clean = preg_replace('/\bvtu_sk_(?:live|test)_[A-Za-z0-9_]+\b/i', '[REDACTED_KEY]', $clean) ?? $clean;
        $clean = preg_replace('/\s+/', ' ', $clean) ?? $clean;

        return mb_substr(trim($clean), 0, 200);
    }
}
