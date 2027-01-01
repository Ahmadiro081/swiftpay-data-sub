<?php

namespace App\Services\Electricity;

use App\Contracts\Integrations\ElectricityProviderInterface;
use App\Exceptions\ElectricityProviderException;

/**
 * Fail-closed default electricity provider used until a real upstream DisCo aggregator is selected.
 */
class NullElectricityProvider implements ElectricityProviderInterface
{
    public function providerName(): string
    {
        return 'null';
    }

    public function verifyMeter(string $discoCode, string $meterNumber, string $meterType): array
    {
        throw new ElectricityProviderException(
            'No electricity provider driver is currently configured.',
            isUncertain: false,
            httpStatus: 503,
        );
    }

    public function vendElectricity(
        string $discoCode,
        string $meterNumber,
        string $meterType,
        int $amountKobo,
        string $reference,
        array $options = [],
    ): array {
        throw new ElectricityProviderException(
            'No electricity provider driver is currently configured.',
            isUncertain: false,
            httpStatus: 503,
        );
    }

    public function queryTransactionStatus(string $reference): array
    {
        throw new ElectricityProviderException(
            'No electricity provider driver is currently configured.',
            isUncertain: true,
            httpStatus: 503,
        );
    }

    public function supportsBalanceEnquiry(): bool
    {
        return false;
    }

    public function getBalance(): ?array
    {
        return null;
    }
}
