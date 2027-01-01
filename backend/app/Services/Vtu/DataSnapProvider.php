<?php

namespace App\Services\Vtu;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\VtuProviderException;
use App\Services\Operations\PerformanceMonitoringService;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Psr\Http\Message\RequestInterface;
use Psr\Http\Message\ResponseInterface;
use Throwable;

/**
 * DataSnap VTU API adapter (https://datasnap.ng/developer-api.php).
 *
 * Uses `Authorization: Token <API_KEY>` authentication, passes DANMUSA's unique
 * transaction reference as `ref`, and fails closed on invalid configuration or
 * ambiguous responses so uncertain purchases are never auto-refunded.
 */
class DataSnapProvider implements VtuProviderInterface
{
    private const NETWORK_IDS = [
        'MTN' => 1,
        'AIRTEL' => 2,
        'GLO' => 3,
        '9MOBILE' => 4,
        'T2' => 4,
        'T2MOBILE' => 4,
    ];

    /**
     * DataSnap VTU airtime endpoint uses 1=MTN, 2=AIRTEL, 3=GLO, 4=9MOBILE (T2).
     */
    private const AIRTIME_NETWORK_IDS = [
        'MTN' => 1,
        'AIRTEL' => 2,
        'GLO' => 3,
        '9MOBILE' => 4,
        'T2' => 4,
        'T2MOBILE' => 4,
    ];

    private readonly string $baseUrl;
    private readonly string $apiKey;
    private readonly int $timeout;

    /**
     * @param  array<string, mixed>|null  $config
     */
    public function __construct(?array $config = null)
    {
        $resolved = $config ?? (array) config('services.datasnap', []);

        $rawBaseUrl = rtrim(trim((string) ($resolved['base_url'] ?? 'https://datasnap.ng')), '/');
        if (str_ends_with(strtolower($rawBaseUrl), '/api')) {
            $rawBaseUrl = substr($rawBaseUrl, 0, -4);
        }
        $this->baseUrl = $rawBaseUrl;
        $this->apiKey = trim((string) ($resolved['api_key'] ?? ''));
        $rawTimeout = (int) ($resolved['timeout'] ?? 25);
        $this->timeout = $rawTimeout > 0 ? max(5, min(60, $rawTimeout)) : 25;
    }

    public function providerName(): string
    {
        return 'datasnap';
    }

    /**
     * Purchase airtime via POST /api/airtime/.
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

        $networkId = $this->resolveAirtimeNetworkId($network);
        $amountNgn = self::koboToNgnMajor($amountKobo);
        $cleanRef = $this->requireReference($reference);
        $airtimeType = trim((string) ($options['airtime_type'] ?? 'VTU'));

        try {
            $response = $this->httpClient()->post('/api/airtime/', [
                'network' => $networkId,
                'phone' => trim($phone),
                'amount' => $amountNgn,
                'airtime_type' => $airtimeType !== '' ? $airtimeType : 'VTU',
                'ref' => $cleanRef,
            ]);
        } catch (ConnectionException $e) {
            throw new VtuProviderException(
                'DataSnap airtime request timed out or could not connect.',
                isUncertain: true,
                httpStatus: 504,
                previous: $e,
            );
        }

        return $this->parseTransactionResponse($response, 'airtime', $cleanRef);
    }

    /**
     * Purchase mobile data bundle via POST /api/data/.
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

        $networkId = $this->resolveNetworkId($network);
        $trimmedPlan = trim($planCode);
        if ($trimmedPlan === '') {
            throw new VtuProviderException(
                'DataSnap data_plan ID is required.',
                isUncertain: false,
                httpStatus: 422,
            );
        }

        $cleanRef = $this->requireReference($reference);
        $dataPlan = ctype_digit($trimmedPlan) ? (int) $trimmedPlan : $trimmedPlan;

        try {
            $response = $this->httpClient()->post('/api/data/', [
                'network' => $networkId,
                'phone' => trim($phone),
                'data_plan' => $dataPlan,
                'ref' => $cleanRef,
            ]);
        } catch (ConnectionException $e) {
            throw new VtuProviderException(
                'DataSnap data purchase request timed out or could not connect.',
                isUncertain: true,
                httpStatus: 504,
                previous: $e,
            );
        }

        return $this->parseTransactionResponse($response, 'data', $cleanRef);
    }

    /**
     * Fetch DataSnap data plans via GET /api/data/plans.php?network={network_id}.
     *
     * @return list<array{variation_code: string, name: string, amount_kobo: int, fixed_price: bool}>
     */
    public function fetchDataPlans(string $network): array
    {
        $this->assertValidConfiguration();

        $networkId = $this->resolveNetworkId($network);
        $response = null;
        $lastException = null;

        // Read-only GET catalogue lookup: allow up to 3 attempts with short backoff on transient connection/timeout errors.
        for ($attempt = 1; $attempt <= 3; $attempt++) {
            try {
                $response = Http::baseUrl($this->baseUrl)
                    ->withHeaders([
                        'Authorization' => 'Token ' . $this->apiKey,
                    ])
                    ->withOptions(['force_ip_resolve' => 'v4'])
                    ->acceptJson()
                    ->timeout($this->timeout)
                    ->connectTimeout(min(20, $this->timeout))
                    ->get('/api/data/plans.php', [
                        'network' => $networkId,
                    ]);
                $lastException = null;
                break;
            } catch (ConnectionException $e) {
                $lastException = $e;
                Log::warning('DataSnap catalogue request connection error.', [
                    'network' => $network,
                    'network_id' => $networkId,
                    'attempt' => $attempt,
                    'error' => $this->sanitizeString($e->getMessage(), 'Connection failed'),
                ]);
                if ($attempt < 3) {
                    usleep(500_000);
                }
            }
        }

        if ($response === null) {
            $rawErr = strtolower((string) ($lastException?->getMessage() ?? ''));
            $isConnectTimeout = str_contains($rawErr, 'connection timed out') || str_contains($rawErr, 'failed to connect');
            $reason = $isConnectTimeout
                ? "DataSnap catalogue connection timed out for {$network} (network={$networkId})."
                : "DataSnap catalogue response timed out for {$network} (network={$networkId}).";

            throw new VtuProviderException(
                $reason,
                isUncertain: true,
                httpStatus: 504,
                previous: $lastException,
            );
        }

        $status = $response->status();
        if (! $response->successful()) {
            $this->throwForHttpError($response, $status, 'catalog');
        }

        $body = $response->json();
        if (! is_array($body)) {
            throw new VtuProviderException(
                'DataSnap returned a malformed data-plans catalog response.',
                isUncertain: true,
                httpStatus: $status,
            );
        }

        $rows = $body['data'] ?? $body['plans'] ?? (array_is_list($body) ? $body : null);
        if (! is_array($rows)) {
            throw new VtuProviderException(
                'DataSnap returned an unexpected data-plans catalog structure.',
                isUncertain: true,
                httpStatus: $status,
            );
        }

        $plans = [];
        foreach ($rows as $item) {
            if (! is_array($item)) {
                continue;
            }

            // DataSnap `id` is the confirmed external identifier sent as `data_plan` on purchase.
            $planId = $item['id']
                ?? $item['data_plan']
                ?? $item['variation_code']
                ?? $item['planId']
                ?? $item['plan_id']
                ?? '';
            $code = trim((string) $planId);
            $legacyPlanId = trim((string) ($item['planId'] ?? $item['plan_id'] ?? ''));

            $rawName = $item['name'] ?? $item['plan_name'] ?? $item['plan'] ?? '';
            $name = trim((string) $rawName);
            if ($name === '' && isset($item['size'])) {
                $validity = trim((string) ($item['validity'] ?? ''));
                $name = trim((string) $item['size'] . ($validity !== '' ? " ({$validity})" : ''));
            }

            $planType = isset($item['type']) && is_string($item['type']) && trim($item['type']) !== ''
                ? trim($item['type'])
                : null;

            $rawDay = $item['day'] ?? $item['validity_days'] ?? null;
            $validityDays = is_numeric($rawDay) && (int) $rawDay > 0 ? (int) $rawDay : null;

            // Prefer `vendorPrice` as reference vendor cost, falling back to `price` or `amount`.
            $amountKobo = self::ngnMajorToKobo(
                $item['vendorPrice'] ?? $item['price'] ?? $item['amount'] ?? null
            );

            if ($code === '' || $name === '' || $amountKobo === null || $amountKobo <= 0) {
                continue;
            }

            $plans[] = [
                'variation_code' => $code,
                'legacy_plan_id' => $legacyPlanId,
                'name' => $name,
                'type' => $planType,
                'validity_days' => $validityDays,
                'amount_kobo' => $amountKobo,
                'fixed_price' => true,
            ];
        }

        return $plans;
    }

    /**
     * Requery transaction status via GET /api/requery/?ref={reference}.
     *
     * Maps DataSnap `transaction_status`:
     * - 0 = SUCCESS
     * - 1 = FAILED
     * - 2 or 5 = PENDING
     *
     * Any 404, 429, 5xx, timeout, or ambiguous payload remains PENDING so
     * uncertain transactions are never auto-refunded.
     *
     * @return array<string, mixed>
     */
    public function queryTransactionStatus(string $reference): array
    {
        $this->assertValidConfiguration();

        $cleanRef = $this->requireReference($reference);

        try {
            $response = $this->httpClient()->get('/api/requery/', [
                'ref' => $cleanRef,
            ]);
        } catch (ConnectionException $e) {
            throw new VtuProviderException(
                'DataSnap transaction requery timed out.',
                isUncertain: true,
                httpStatus: 504,
                previous: $e,
            );
        }

        if ($response->status() === 404) {
            return [
                'status' => self::OUTCOME_PENDING,
                'provider_reference' => $cleanRef,
                'message' => 'DataSnap transaction lookup returned 404; keeping pending for safe reconciliation.',
            ];
        }

        return $this->parseTransactionResponse($response, 'status_query', $cleanRef);
    }

    public function supportsBalanceEnquiry(): bool
    {
        return false;
    }

    public function getBalance(): ?array
    {
        return null;
    }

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
     * Convert an observed Naira balance value (`balance_after` / `newbal`) into
     * non-negative integer kobo without floating-point precision loss.
     */
    public static function observedBalanceToKobo(mixed $value): ?int
    {
        if (is_bool($value) || is_array($value) || is_object($value) || $value === null) {
            return null;
        }

        $str = is_int($value)
            ? (string) $value
            : (is_string($value) ? trim($value) : (is_float($value) ? sprintf('%.2F', $value) : ''));

        if (preg_match('/^\d+(?:\.\d{1,2})?$/', $str) !== 1) {
            return null;
        }

        $koboStr = bcmul($str, '100', 0);

        return bccomp($koboStr, '0', 0) >= 0 ? (int) $koboStr : null;
    }

    /**
     * @param  array<string, mixed>  $payload
     * @param  array<string, mixed>  $body
     */
    private function recordObservedBalanceFromPayload(array $payload, array $body, string $operation): void
    {
        $rawBalance = $payload['balance_after']
            ?? $payload['newbal']
            ?? $body['balance_after']
            ?? $body['newbal']
            ?? null;

        $balanceKobo = self::observedBalanceToKobo($rawBalance);
        if ($balanceKobo === null) {
            return;
        }

        $source = $operation === 'status_query' ? 'requery' : 'transaction';

        try {
            app(VtuDataProviderSettingService::class)->recordDataSnapObservedBalance($balanceKobo, $source);
        } catch (Throwable) {
            // Never allow balance telemetry persistence to disrupt VTU processing.
        }
    }

    private function assertValidConfiguration(): void
    {
        if ($this->baseUrl === '' || ! str_starts_with(strtolower($this->baseUrl), 'https://')) {
            throw new VtuProviderException(
                'DataSnap base URL must be a valid HTTPS URL.',
                isUncertain: false,
                httpStatus: 503,
            );
        }

        if ($this->apiKey === '') {
            throw new VtuProviderException(
                'DataSnap API key is not configured.',
                isUncertain: false,
                httpStatus: 503,
            );
        }
    }

    private function httpClient(): PendingRequest
    {
        return Http::baseUrl($this->baseUrl)
            ->withHeaders([
                'Authorization' => 'Token ' . $this->apiKey,
            ])
            ->withOptions(['force_ip_resolve' => 'v4'])
            ->acceptJson()
            ->asJson()
            ->timeout($this->timeout)
            ->connectTimeout(min(15, $this->timeout))
            ->withMiddleware(static function (callable $handler): callable {
                return static function (RequestInterface $request, array $options) use ($handler) {
                    $startedAtNs = hrtime(true);

                    return $handler($request, $options)->then(
                        static function (ResponseInterface $response) use ($startedAtNs): ResponseInterface {
                            $durationMs = (int) round((hrtime(true) - $startedAtNs) / 1_000_000);
                            $failed = $response->getStatusCode() >= 500 || $response->getStatusCode() === 429;
                            try {
                                app(PerformanceMonitoringService::class)->recordExternalServiceCall('datasnap', $durationMs, $failed);
                            } catch (Throwable) {
                            }

                            return $response;
                        },
                        static function (mixed $reason) use ($startedAtNs) {
                            $durationMs = (int) round((hrtime(true) - $startedAtNs) / 1_000_000);
                            try {
                                app(PerformanceMonitoringService::class)->recordExternalServiceCall('datasnap', $durationMs, true);
                            } catch (Throwable) {
                            }

                            return \GuzzleHttp\Promise\Create::rejectionFor($reason);
                        }
                    );
                };
            });
    }

    private function resolveNetworkId(string $network): int
    {
        return $this->resolveNetworkFromMap($network, self::NETWORK_IDS);
    }

    private function resolveAirtimeNetworkId(string $network): int
    {
        return $this->resolveNetworkFromMap($network, self::AIRTIME_NETWORK_IDS);
    }

    /**
     * @param  array<string, int>  $map
     */
    private function resolveNetworkFromMap(string $network, array $map): int
    {
        $normalized = strtoupper(trim($network));

        if (! isset($map[$normalized])) {
            throw new VtuProviderException(
                'Unsupported DataSnap network identifier.',
                isUncertain: false,
                httpStatus: 422,
            );
        }

        return $map[$normalized];
    }

    private function requireReference(string $reference): string
    {
        $clean = trim($reference);
        if ($clean === '') {
            throw new VtuProviderException(
                'Transaction reference is required for DataSnap requests.',
                isUncertain: false,
                httpStatus: 422,
            );
        }

        return $clean;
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

        $body = $this->decodeJsonBody($response);
        if (! is_array($body)) {
            Log::warning('DataSnap returned a non-JSON 2xx payload; keeping pending.', [
                'operation' => $operation,
                'http_status' => $status,
                'content_type' => $response->header('Content-Type'),
                'body_preview' => mb_substr($this->sanitizeString($response->body(), '[empty]'), 0, 160),
            ]);

            return [
                'status' => self::OUTCOME_PENDING,
                'provider_reference' => $fallbackReference,
                'message' => 'DataSnap returned an incomplete response; transaction remains pending confirmation.',
            ];
        }

        $payload = is_array($body['data'] ?? null) ? $body['data'] : $body;
        $this->recordObservedBalanceFromPayload($payload, $body, $operation);
        $rawTxStatus = $payload['transaction_status'] ?? $body['transaction_status'] ?? null;

        $mappedStatus = $this->mapTransactionStatus($rawTxStatus);
        if ($mappedStatus === null) {
            $rawTextStatus = $payload['status'] ?? $body['status'] ?? null;
            if (is_string($rawTextStatus)) {
                $normalizedText = strtolower(trim($rawTextStatus));
                if (in_array($normalizedText, ['success', 'successful', 'completed', 'delivered'], true)) {
                    $mappedStatus = self::OUTCOME_SUCCESS;
                }
            }
        }

        $rawMsg = is_string($payload['message'] ?? null)
            ? $payload['message']
            : (is_string($payload['msg'] ?? null)
                ? $payload['msg']
                : (is_string($body['message'] ?? null)
                    ? $body['message']
                    : (is_string($body['msg'] ?? null) ? $body['msg'] : null)));

        if ($mappedStatus === null && $operation !== 'status_query' && $this->isProviderInsufficientFundsMessage($rawMsg)) {
            Log::warning('DataSnap rejected purchase due to insufficient merchant wallet balance; failing order safely.', [
                'operation' => $operation,
                'http_status' => $status,
            ]);

            return [
                'status' => self::OUTCOME_FAILED,
                'provider_reference' => $this->extractProviderReference($payload, $body, $fallbackReference),
                'message' => 'Service is temporarily unavailable. Your wallet has been refunded.',
            ];
        }

        if ($mappedStatus === null) {
            Log::warning('DataSnap returned an unrecognized or missing transaction_status; keeping pending.', [
                'operation' => $operation,
                'http_status' => $status,
            ]);

            return [
                'status' => self::OUTCOME_PENDING,
                'provider_reference' => $this->extractProviderReference($payload, $body, $fallbackReference),
                'message' => 'DataSnap returned an unrecognized transaction status; awaiting confirmation.',
            ];
        }

        $providerRef = $this->extractProviderReference($payload, $body, $fallbackReference);

        $safeMessage = $this->sanitizeString(
            $rawMsg,
            match ($mappedStatus) {
                self::OUTCOME_SUCCESS => 'DataSnap transaction completed.',
                self::OUTCOME_FAILED => 'DataSnap confirmed transaction failure.',
                default => 'DataSnap transaction is processing.',
            },
        );

        return [
            'status' => $mappedStatus,
            'provider_reference' => $providerRef,
            'message' => $safeMessage,
        ];
    }

    /**
     * Map DataSnap documented `transaction_status` values:
     * - 0 => SUCCESS
     * - 1 => FAILED
     * - 2 or 5 => PENDING
     */
    private function mapTransactionStatus(mixed $rawStatus): ?string
    {
        if ($rawStatus === null || is_bool($rawStatus) || is_array($rawStatus) || is_object($rawStatus)) {
            return null;
        }

        $normalized = is_int($rawStatus) ? (string) $rawStatus : trim((string) $rawStatus);

        return match ($normalized) {
            '0' => self::OUTCOME_SUCCESS,
            '1' => self::OUTCOME_FAILED,
            '2', '5' => self::OUTCOME_PENDING,
            default => null,
        };
    }

    /**
     * @param  array<string, mixed>  $payload
     * @param  array<string, mixed>  $body
     */
    private function extractProviderReference(array $payload, array $body, ?string $fallbackReference): ?string
    {
        foreach (['ref', 'reference', 'transaction_id', 'id'] as $key) {
            $val = $payload[$key] ?? $body[$key] ?? null;
            if (is_string($val) && trim($val) !== '') {
                return trim($val);
            }
            if (is_int($val)) {
                return (string) $val;
            }
        }

        return $fallbackReference;
    }

    private function throwForHttpError(
        Response $response,
        int $status,
        string $operation,
        ?string $fallbackReference = null,
    ): never {
        $body = $response->json();
        $rawMessage = is_array($body)
            ? (is_string($body['message'] ?? null)
                ? $body['message']
                : (is_string($body['msg'] ?? null) ? $body['msg'] : null))
            : null;

        $isInsufficientFunds = $operation !== 'status_query' && $this->isProviderInsufficientFundsMessage($rawMessage);

        if (in_array($status, [401, 403], true)) {
            $safeMessage = 'DataSnap authentication failed.';
        } elseif ($isInsufficientFunds) {
            $safeMessage = 'Service is temporarily unavailable. Your wallet has been refunded.';
        } else {
            $safeMessage = $this->sanitizeString($rawMessage, "DataSnap request failed with HTTP {$status}.");
        }

        // During status_query (GET /api/requery/), HTTP 422 must remain uncertain/PENDING so
        // an ambiguous requery error never triggers an automatic refund.
        // On POST airtime/data requests, 401/403 (auth rejection), 422 (input validation),
        // and explicit merchant insufficient-balance rejections (e.g. 400/402) are non-uncertain.
        $nonUncertainStatuses = $operation === 'status_query'
            ? [401, 403]
            : [401, 403, 422];
        $isUncertain = ! in_array($status, $nonUncertainStatuses, true)
            && ! ($isInsufficientFunds && in_array($status, [400, 402], true));

        Log::warning('DataSnap HTTP error response.', [
            'operation' => $operation,
            'http_status' => $status,
            'uncertain' => $isUncertain,
            'insufficient_merchant_funds' => $isInsufficientFunds,
        ]);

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

    /**
     * Decode a JSON response body, recovering embedded JSON if the upstream
     * PHP endpoint prepended notices or whitespace before the JSON object.
     *
     * @return array<string, mixed>|null
     */
    private function decodeJsonBody(Response $response): ?array
    {
        $decoded = $response->json();
        if (is_array($decoded)) {
            return $decoded;
        }

        $raw = trim((string) $response->body());
        if ($raw === '') {
            return null;
        }

        $start = strpos($raw, '{');
        $end = strrpos($raw, '}');
        if ($start === false || $end === false || $end <= $start) {
            return null;
        }

        $embedded = json_decode(substr($raw, $start, $end - $start + 1), true);

        return json_last_error() === JSON_ERROR_NONE && is_array($embedded)
            ? $embedded
            : null;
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
        $clean = preg_replace('/(?:Token|Bearer)\s+[A-Za-z0-9\-._~+\/=]+/i', '[REDACTED_AUTH]', $clean) ?? $clean;
        $clean = preg_replace('/\s+/', ' ', $clean) ?? $clean;

        return mb_substr(trim($clean), 0, 200);
    }
}
