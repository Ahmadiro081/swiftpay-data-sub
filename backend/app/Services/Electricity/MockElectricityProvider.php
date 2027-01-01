<?php

namespace App\Services\Electricity;

use App\Contracts\Integrations\ElectricityProviderInterface;
use App\Exceptions\ElectricityProviderException;
use Closure;

/**
 * Deterministic offline mock electricity provider for isolated automated tests.
 * Never performs live network requests.
 */
class MockElectricityProvider implements ElectricityProviderInterface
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
    private int $mockBalanceKobo = 25000000;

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

    public function configureBalance(bool $supported, int $balanceKobo = 25000000): self
    {
        $this->supportsBalance = $supported;
        $this->mockBalanceKobo = $balanceKobo;

        return $this;
    }

    public function verifyMeter(string $discoCode, string $meterNumber, string $meterType): array
    {
        $request = [
            'type' => 'verify_meter',
            'disco_code' => $discoCode,
            'meter_number' => $meterNumber,
            'meter_type' => $meterType,
        ];
        $this->recordedRequests[] = $request;

        if ($this->verifyHandler !== null) {
            return ($this->verifyHandler)($request);
        }

        return [
            'valid' => true,
            'customer_name' => 'IBRAHIM MUSA DANJUMA',
            'customer_address' => '14 Kofar Kaura Layout, Katsina',
            'tariff_class' => 'Band A - NMD',
            'message' => 'Mock meter verified successfully.',
        ];
    }

    public function vendElectricity(
        string $discoCode,
        string $meterNumber,
        string $meterType,
        int $amountKobo,
        string $reference,
        array $options = [],
    ): array {
        $request = [
            'type' => 'vend_electricity',
            'disco_code' => $discoCode,
            'meter_number' => $meterNumber,
            'meter_type' => $meterType,
            'amount_kobo' => $amountKobo,
            'reference' => $reference,
            'options' => $options,
        ];
        $this->recordedRequests[] = $request;

        if ($this->vendHandler !== null) {
            return ($this->vendHandler)($request);
        }

        return $this->buildDefaultVendResponse($reference, $meterType, $amountKobo);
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

        return $this->buildDefaultVendResponse($reference, self::METER_TYPE_PREPAID, 500000);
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
    private function buildDefaultVendResponse(string $reference, string $meterType, int $amountKobo): array
    {
        if ($this->defaultVendOutcome === 'timeout') {
            throw new ElectricityProviderException(
                'Upstream electricity provider timed out.',
                isUncertain: true,
                httpStatus: 504,
            );
        }

        if ($this->defaultVendOutcome === 'uncertain_error') {
            throw new ElectricityProviderException(
                'Upstream electricity provider returned an ambiguous error.',
                isUncertain: true,
                httpStatus: 502,
            );
        }

        $hash = substr(preg_replace('/\D/', '', md5($reference) . '12345678901234567890'), 0, 20);
        $formattedToken = implode('-', str_split($hash, 4));
        $units = number_format(max(1.0, ($amountKobo / 100) / 225.0), 2, '.', '') . ' kWh';

        $isPrepaid = strtolower($meterType) === self::METER_TYPE_PREPAID;

        return [
            'status' => $this->defaultVendOutcome,
            'provider_reference' => 'MOCK-ELC-' . substr(md5($reference), 0, 10),
            'token' => ($this->defaultVendOutcome === self::OUTCOME_SUCCESS && $isPrepaid) ? $formattedToken : null,
            'units' => ($this->defaultVendOutcome === self::OUTCOME_SUCCESS && $isPrepaid) ? $units : null,
            'message' => match ($this->defaultVendOutcome) {
                self::OUTCOME_SUCCESS => $isPrepaid ? 'Prepaid token generated successfully.' : 'Postpaid bill payment confirmed.',
                self::OUTCOME_FAILED => 'Mock electricity provider confirmed failure.',
                default => 'Electricity payment is pending DisCo confirmation.',
            },
        ];
    }
}
