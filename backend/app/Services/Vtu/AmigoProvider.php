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
 * Amigo Data API adapter (https://amigo.ng/developers.html#data-quickstart).
 *
 * Uses `X-API-Key` authentication, `Idempotency-Key` for safe retries, and
 * fails closed on timeouts or ambiguous responses so uncertain purchases are
 * never auto-refunded.
 */
class AmigoProvider implements VtuProviderInterface
{
    /**
     * Amigo network IDs: MTN = 1, Glo = 2, 9mobile = 3, Airtel = 4.
     */
    private const NETWORK_IDS = [
        'MTN' => 1,
        'GLO' => 2,
        '9MOBILE' => 3,
        'T2' => 3,
        'T2MOBILE' => 3,
        'AIRTEL' => 4,
    ];

    private readonly string $baseUrl;
    private readonly string $apiKey;
    private readonly string $environment;
    private readonly bool $liveEnabled;
    private readonly int $timeout;

    /**
     * @param  array<string, mixed>|null  $config
     */
    public function __construct(?array $config = null)
    {
        $resolved = $config ?? (array) config('services.amigo', []);

        $this->baseUrl = rtrim(trim((string) ($resolved['base_url'] ?? 'https://amigo.ng/api')), '/');
        $this->apiKey = trim((string) ($resolved['api_key'] ?? ''));
        $env = strtolower(trim((string) ($resolved['environment'] ?? 'sandbox')));
        $this->environment = $env !== '' ? $env : 'sandbox';
        $this->liveEnabled = filter_var($resolved['live_enabled'] ?? false, FILTER_VALIDATE_BOOL);
        $rawTimeout = (int) ($resolved['timeout'] ?? 25);
        $this->timeout = $rawTimeout > 0 ? max(5, min(60, $rawTimeout)) : 25;
    }

    public function providerName(): string
    {
        return 'amigo';
    }

    public function purchaseAirtime(
        string $network,
        string $phone,
        int $amountKobo,
        string $reference,
        array $options = [],
    ): array {
        throw new VtuProviderException(
            'Amigo provider is configured for data bundles only and does not support airtime.',
            isUncertain: false,
            httpStatus: 422,
        );
    }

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
                'Amigo plan ID is required.',
                isUncertain: false,
                httpStatus: 422,
            );
        }

        $cleanRef = $this->requireReference($reference);
        $idempotencyKey = trim((string) ($options['provider_idempotency_key'] ?? $cleanRef));
        if ($idempotencyKey === '') {
            $idempotencyKey = $cleanRef;
        }
        $idempotencyKey = substr($idempotencyKey, 0, 80);

        $planValue = ctype_digit($trimmedPlan) ? (int) $trimmedPlan : $trimmedPlan;

        try {
            $response = $this->httpClient([
                'Idempotency-Key' => $idempotencyKey,
            ])->post('/data/', [
                'network' => $networkId,
                'mobile_number' => trim($phone),
                'plan' => $planValue,
                'Ported_number' => true,
            ]);
        } catch (ConnectionException $e) {
            throw new VtuProviderException(
                'Amigo data purchase request timed out or could not connect.',
                isUncertain: true,
                httpStatus: 504,
                previous: $e,
            );
        }

        return $this->parseTransactionResponse($response, 'data', $cleanRef);
    }

    public function queryTransactionStatus(string $reference): array
    {
        $this->assertValidConfiguration();

        $cleanRef = $this->requireReference($reference);

        try {
            $response = $this->httpClient()->get('/data/status/', [
                'ref' => $cleanRef,
            ]);
        } catch (ConnectionException $e) {
            throw new VtuProviderException(
                'Amigo transaction status request timed out.',
                isUncertain: true,
                httpStatus: 504,
                previous: $e,
            );
        }

        if ($response->status() === 404) {
            return [
                'status' => self::OUTCOME_PENDING,
                'provider_reference' => $cleanRef,
                'message' => 'Amigo status lookup returned 404; keeping pending for safe reconciliation.',
            ];
        }

        return $this->parseTransactionResponse($response, 'status_query', $cleanRef);
    }

    public function supportsBalanceEnquiry(): bool
    {
        return true;
    }

    public function getBalance(): ?array
    {
        $this->assertValidConfiguration();

        try {
            $response = $this->httpClient()->get('/wallet/');
        } catch (ConnectionException $e) {
            throw new VtuProviderException(
                'Amigo wallet balance request timed out.',
                isUncertain: true,
                httpStatus: 504,
                previous: $e,
            );
        }

        if (! $response->successful()) {
            throw new VtuProviderException(
                'Unable to retrieve Amigo wallet balance.',
                isUncertain: true,
                httpStatus: $response->status(),
            );
        }

        $body = $response->json();
        $payload = is_array($body['data'] ?? null) ? $body['data'] : (is_array($body) ? $body : []);
        $rawBalance = $payload['balance'] ?? $payload['wallet_balance'] ?? $body['balance'] ?? null;

        if (! is_numeric($rawBalance)) {
            throw new VtuProviderException(
                'Amigo returned an unrecognized wallet balance format.',
                isUncertain: true,
                httpStatus: $response->status(),
            );
        }

        return [
            'balance_kobo' => (int) round(((float) $rawBalance) * 100),
            'currency' => 'NGN',
        ];
    }

    public function resolveNetworkId(string $network): int
    {
        $normalized = strtoupper(trim($network));
        if (! isset(self::NETWORK_IDS[$normalized])) {
            throw new VtuProviderException(
                'Unsupported Amigo network identifier.',
                isUncertain: false,
                httpStatus: 422,
            );
        }

        return self::NETWORK_IDS[$normalized];
    }

    private function assertValidConfiguration(): void
    {
        if ($this->baseUrl === '' || ! str_starts_with(strtolower($this->baseUrl), 'https://')) {
            throw new VtuProviderException(
                'Amigo base URL must be a valid HTTPS URL.',
                isUncertain: false,
                httpStatus: 503,
            );
        }

        if ($this->apiKey === '') {
            throw new VtuProviderException(
                'Amigo API key is not configured.',
                isUncertain: false,
                httpStatus: 503,
            );
        }

        if ($this->environment === 'production' && ! $this->liveEnabled) {
            throw new VtuProviderException(
                'Amigo live mode is disabled until AMIGO_LIVE_ENABLED=true is explicitly configured.',
                isUncertain: false,
                httpStatus: 503,
            );
        }
    }

    private function requireReference(string $reference): string
    {
        $clean = trim($reference);
        if ($clean === '') {
            throw new VtuProviderException(
                'Transaction reference is required for Amigo requests.',
                isUncertain: false,
                httpStatus: 422,
            );
        }

        return $clean;
    }

    /**
     * @param  array<string, string>  $extraHeaders
     */
    private function httpClient(array $extraHeaders = []): PendingRequest
    {
        return Http::baseUrl($this->baseUrl)
            ->withHeaders(array_merge([
                'X-API-Key' => $this->apiKey,
            ], $extraHeaders))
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
                                app(PerformanceMonitoringService::class)->recordExternalServiceCall('amigo', $durationMs, $failed);
                            } catch (Throwable) {
                            }

                            return $response;
                        },
                        static function (mixed $reason) use ($startedAtNs) {
                            $durationMs = (int) round((hrtime(true) - $startedAtNs) / 1_000_000);
                            try {
                                app(PerformanceMonitoringService::class)->recordExternalServiceCall('amigo', $durationMs, true);
                            } catch (Throwable) {
                            }

                            return \GuzzleHttp\Promise\Create::rejectionFor($reason);
                        }
                    );
                };
            });
    }

    /**
     * @return array<string, mixed>
     */
    private function parseTransactionResponse(Response $response, string $operation, ?string $fallbackReference = null): array
    {
        $status = $response->status();

        if (! $response->successful()) {
            $body = $response->json();
            $rawMsg = is_array($body)
                ? ($body['message'] ?? $body['detail'] ?? $body['error'] ?? null)
                : null;
            $safeMsg = is_string($rawMsg) && trim($rawMsg) !== ''
                ? mb_substr(trim($rawMsg), 0, 200)
                : "Amigo {$operation} failed with HTTP {$status}.";

            // 429 and 5xx are uncertain so we never auto-refund on transient errors.
            $isUncertain = $status === 429 || $status >= 500 || $status === 408;

            throw new VtuProviderException(
                $safeMsg,
                isUncertain: $isUncertain,
                httpStatus: $status,
                providerReference: $fallbackReference,
            );
        }

        $body = $response->json();
        if (! is_array($body)) {
            Log::warning('Amigo returned a non-JSON 2xx payload; keeping pending.', [
                'operation' => $operation,
                'http_status' => $status,
            ]);

            return [
                'status' => self::OUTCOME_PENDING,
                'provider_reference' => $fallbackReference,
                'message' => 'Amigo returned an incomplete response; transaction remains pending confirmation.',
            ];
        }

        $payload = is_array($body['data'] ?? null) ? $body['data'] : $body;
        $rawStatus = $payload['status'] ?? $body['status'] ?? null;
        $successFlag = $payload['success'] ?? $body['success'] ?? null;

        $mappedStatus = null;
        if (is_string($rawStatus)) {
            $s = strtolower(trim($rawStatus));
            if (in_array($s, ['success', 'successful', 'delivered', 'completed', 'ok'], true)) {
                $mappedStatus = self::OUTCOME_SUCCESS;
            } elseif (in_array($s, ['failed', 'fail', 'rejected', 'declined', 'error', 'cancelled'], true)) {
                $mappedStatus = self::OUTCOME_FAILED;
            } elseif (in_array($s, ['pending', 'processing', 'queued', 'initiated'], true)) {
                $mappedStatus = self::OUTCOME_PENDING;
            }
        } elseif ($successFlag === true) {
            $mappedStatus = self::OUTCOME_SUCCESS;
        } elseif ($successFlag === false && $operation !== 'status_query') {
            $mappedStatus = self::OUTCOME_FAILED;
        }

        $providerRef = $payload['ref']
            ?? $payload['reference']
            ?? $payload['transaction_id']
            ?? $payload['id']
            ?? $body['ref']
            ?? $body['reference']
            ?? $fallbackReference;
        $providerRefStr = is_scalar($providerRef) ? trim((string) $providerRef) : $fallbackReference;

        $rawMsg = $payload['message'] ?? $body['message'] ?? null;
        $safeMsg = is_string($rawMsg) && trim($rawMsg) !== ''
            ? mb_substr(trim($rawMsg), 0, 200)
            : match ($mappedStatus) {
                self::OUTCOME_SUCCESS => 'Amigo data transaction completed.',
                self::OUTCOME_FAILED => 'Amigo confirmed transaction failure.',
                default => 'Amigo transaction is pending confirmation.',
            };

        return [
            'status' => $mappedStatus ?? self::OUTCOME_PENDING,
            'provider_reference' => $providerRefStr ?: $fallbackReference,
            'message' => $safeMsg,
        ];
    }
}
