<?php

namespace App\Services\CableTv;

use App\Contracts\Integrations\CableTvProviderInterface;
use App\Exceptions\CableTvProviderException;
use Closure;

/**
 * Deterministic offline mock Cable TV provider for isolated tests (DStv, GOtv, StarTimes).
 * Never makes live network calls.
 */
class MockCableTvProvider implements CableTvProviderInterface
{
    /**
     * @var list<array<string, mixed>>
     */
    public array $recordedRequests = [];

    private string $defaultVendOutcome = self::OUTCOME_SUCCESS;
    private ?Closure $verifyHandler = null;
    private ?Closure $vendHandler = null;
    private ?Closure $statusHandler = null;
    private bool $supportsBalance = true;
    private int $mockBalanceKobo = 30000000;

    public function providerName(): string
    {
        return 'mock';
    }

    public function setDefaultVendOutcome(string $outcome): self
    {
        $this->defaultVendOutcome = $outcome;

        return $this;
    }

    public function usingVerifyHandler(?Closure $handler): self
    {
        $this->verifyHandler = $handler;

        return $this;
    }

    public function usingVendHandler(?Closure $handler): self
    {
        $this->vendHandler = $handler;

        return $this;
    }

    public function usingStatusHandler(?Closure $handler): self
    {
        $this->statusHandler = $handler;

        return $this;
    }

    public function configureBalance(bool $supported, int $balanceKobo = 30000000): self
    {
        $this->supportsBalance = $supported;
        $this->mockBalanceKobo = $balanceKobo;

        return $this;
    }

    public function verifySmartcard(string $providerCode, string $smartcardNumber): array
    {
        $request = [
            'type' => 'verify_smartcard',
            'provider_code' => $providerCode,
            'smartcard_number' => $smartcardNumber,
        ];
        $this->recordedRequests[] = $request;

        if ($this->verifyHandler !== null) {
            return ($this->verifyHandler)($request);
        }

        $bouquet = match (true) {
            str_contains(strtoupper($providerCode), 'DSTV') => 'DStv Compact',
            str_contains(strtoupper($providerCode), 'GOTV') => 'GOtv Max',
            str_contains(strtoupper($providerCode), 'STARTIMES') => 'StarTimes Classic',
            default => 'Standard Bouquet',
        };

        return [
            'valid' => true,
            'customer_name' => 'AMINU BELLO KATSINA',
            'customer_status' => 'ACTIVE',
            'current_bouquet' => $bouquet,
            'due_date' => '2026-12-31',
            'message' => 'Mock smartcard verified successfully.',
        ];
    }

    public function vendSubscription(
        string $providerCode,
        string $smartcardNumber,
        string $bouquetCode,
        int $amountKobo,
        string $reference,
        array $options = [],
    ): array {
        $request = [
            'type' => 'vend_subscription',
            'provider_code' => $providerCode,
            'smartcard_number' => $smartcardNumber,
            'bouquet_code' => $bouquetCode,
            'amount_kobo' => $amountKobo,
            'reference' => $reference,
            'options' => $options,
        ];
        $this->recordedRequests[] = $request;

        if ($this->vendHandler !== null) {
            return ($this->vendHandler)($request);
        }

        return $this->buildDefaultVendResponse($reference);
    }

    public function queryTransactionStatus(string $reference): array
    {
        $this->recordedRequests[] = [
            'type' => 'status_query',
            'reference' => $reference,
        ];

        if ($this->statusHandler !== null) {
            return ($this->statusHandler)($reference);
        }

        return $this->buildDefaultVendResponse($reference);
    }

    public function supportsBalanceEnquiry(): bool
    {
        return $this->supportsBalance;
    }

    public function getBalance(): ?array
    {
        if (! $this->supportsBalance) {
            return null;
        }

        return [
            'balance_kobo' => $this->mockBalanceKobo,
            'currency' => 'NGN',
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function buildDefaultVendResponse(string $reference): array
    {
        if ($this->defaultVendOutcome === 'timeout') {
            throw new CableTvProviderException(
                'Upstream Cable TV provider timed out.',
                isUncertain: true,
                httpStatus: 504,
            );
        }

        if ($this->defaultVendOutcome === 'uncertain_error') {
            throw new CableTvProviderException(
                'Upstream Cable TV provider returned an ambiguous error.',
                isUncertain: true,
                httpStatus: 502,
            );
        }

        return [
            'status' => $this->defaultVendOutcome,
            'provider_reference' => 'MOCK-CBL-' . substr(md5($reference), 0, 10),
            'message' => match ($this->defaultVendOutcome) {
                self::OUTCOME_SUCCESS => 'Cable TV subscription activated successfully.',
                self::OUTCOME_FAILED => 'Mock Cable TV provider confirmed failure.',
                default => 'Cable TV subscription is pending provider confirmation.',
            },
        ];
    }
}
