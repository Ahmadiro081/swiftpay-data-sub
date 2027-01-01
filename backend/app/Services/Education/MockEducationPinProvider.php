<?php

namespace App\Services\Education;

use App\Contracts\Integrations\EducationPinProviderInterface;
use App\Exceptions\EducationPinProviderException;
use Closure;

/**
 * Deterministic offline mock Education PIN provider for isolated tests (WAEC, NECO, JAMB).
 * Never makes live network calls.
 */
class MockEducationPinProvider implements EducationPinProviderInterface
{
    /**
     * @var list<array<string, mixed>>
     */
    public array $recordedRequests = [];

    private string $defaultOutcome = self::OUTCOME_SUCCESS;
    private ?Closure $purchaseHandler = null;
    private ?Closure $statusHandler = null;
    private bool $supportsBalance = true;
    private int $mockBalanceKobo = 40000000;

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

    public function configureBalance(bool $supported, int $balanceKobo = 40000000): self
    {
        $this->supportsBalance = $supported;
        $this->mockBalanceKobo = $balanceKobo;

        return $this;
    }

    public function purchasePin(
        string $examBody,
        string $productCode,
        int $quantity,
        string $reference,
        array $options = [],
    ): array {
        $request = [
            'type' => 'purchase_pin',
            'exam_body' => $examBody,
            'product_code' => $productCode,
            'quantity' => $quantity,
            'reference' => $reference,
            'options' => $options,
        ];
        $this->recordedRequests[] = $request;

        if ($this->purchaseHandler !== null) {
            return ($this->purchaseHandler)($request);
        }

        return $this->buildDefaultResponse($examBody, $quantity, $reference);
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

        return $this->buildDefaultResponse('WAEC', 1, $reference);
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
    private function buildDefaultResponse(string $examBody, int $quantity, string $reference): array
    {
        if ($this->defaultOutcome === 'timeout') {
            throw new EducationPinProviderException(
                'Upstream Education PIN provider timed out.',
                isUncertain: true,
                httpStatus: 504,
            );
        }

        if ($this->defaultOutcome === 'uncertain_error') {
            throw new EducationPinProviderException(
                'Upstream Education PIN provider returned an ambiguous error.',
                isUncertain: true,
                httpStatus: 502,
            );
        }

        $pins = [];
        if ($this->defaultOutcome === self::OUTCOME_SUCCESS) {
            $prefix = strtoupper(substr(preg_replace('/[^A-Za-z]/', '', $examBody) ?: 'EDU', 0, 4));
            for ($i = 1; $i <= max(1, $quantity); $i++) {
                $digits = substr(preg_replace('/\D/', '', md5($reference . '-' . $i) . '9876543210123456'), 0, 12);
                $serialDigits = substr(preg_replace('/\D/', '', sha1($reference . '-' . $i) . '1234567890123456'), 0, 10);
                $pins[] = [
                    'pin' => implode('-', str_split($digits, 4)),
                    'serial_number' => $prefix . 'SN' . $serialDigits,
                ];
            }
        }

        return [
            'status' => $this->defaultOutcome,
            'provider_reference' => 'MOCK-EDU-' . substr(md5($reference), 0, 10),
            'pins' => $pins,
            'message' => match ($this->defaultOutcome) {
                self::OUTCOME_SUCCESS => 'Education PIN generated successfully.',
                self::OUTCOME_FAILED => 'Mock Education PIN provider confirmed failure.',
                default => 'Education PIN purchase is pending provider confirmation.',
            },
        ];
    }
}
