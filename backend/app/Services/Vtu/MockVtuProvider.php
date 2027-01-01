<?php

namespace App\Services\Vtu;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\VtuProviderException;
use Closure;

/**
 * Deterministic, offline mock VTU provider for automated testing.
 * Never performs live network requests.
 */
class MockVtuProvider implements VtuProviderInterface
{
    /**
     * @var list<array<string, mixed>>
     */
    public array $recordedRequests = [];

    private string $defaultOutcome = self::OUTCOME_SUCCESS;
    private ?Closure $purchaseHandler = null;
    private ?Closure $statusHandler = null;
    private bool $supportsBalance = true;
    private int $mockBalanceKobo = 10000000;

    public function providerName(): string
    {
        return 'mock';
    }

    public function setDefaultOutcome(string $outcome): self
    {
        $this->defaultOutcome = $outcome;

        return $this;
    }

    public function usingPurchaseHandler(?Closure $handler): self
    {
        $this->purchaseHandler = $handler;

        return $this;
    }

    public function usingStatusHandler(?Closure $handler): self
    {
        $this->statusHandler = $handler;

        return $this;
    }

    public function configureBalance(bool $supported, int $balanceKobo = 10000000): self
    {
        $this->supportsBalance = $supported;
        $this->mockBalanceKobo = $balanceKobo;

        return $this;
    }

    public function purchaseAirtime(
        string $network,
        string $phone,
        int $amountKobo,
        string $reference,
        array $options = [],
    ): array {
        $request = [
            'type' => 'airtime',
            'network' => $network,
            'phone' => $phone,
            'amount_kobo' => $amountKobo,
            'reference' => $reference,
            'options' => $options,
        ];
        $this->recordedRequests[] = $request;

        if ($this->purchaseHandler !== null) {
            return ($this->purchaseHandler)($request);
        }

        return $this->buildDefaultResponse($reference);
    }

    public function purchaseData(
        string $network,
        string $phone,
        string $planCode,
        string $reference,
        array $options = [],
    ): array {
        $request = [
            'type' => 'data',
            'network' => $network,
            'phone' => $phone,
            'plan_code' => $planCode,
            'reference' => $reference,
            'options' => $options,
        ];
        $this->recordedRequests[] = $request;

        if ($this->purchaseHandler !== null) {
            return ($this->purchaseHandler)($request);
        }

        return $this->buildDefaultResponse($reference);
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

        return $this->buildDefaultResponse($reference);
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
    private function buildDefaultResponse(string $reference): array
    {
        if ($this->defaultOutcome === 'timeout') {
            throw new VtuProviderException(
                'Upstream VTU provider timed out.',
                isUncertain: true,
                httpStatus: 504,
            );
        }

        if ($this->defaultOutcome === 'uncertain_error') {
            throw new VtuProviderException(
                'Upstream VTU provider returned an ambiguous server error.',
                isUncertain: true,
                httpStatus: 502,
            );
        }

        return [
            'status' => $this->defaultOutcome,
            'provider_reference' => 'MOCK-PRV-' . substr(md5($reference), 0, 10),
            'message' => match ($this->defaultOutcome) {
                self::OUTCOME_SUCCESS => 'Mock delivery successful.',
                self::OUTCOME_FAILED => 'Mock provider confirmed failure.',
                default => 'Mock delivery pending confirmation.',
            },
        ];
    }
}
