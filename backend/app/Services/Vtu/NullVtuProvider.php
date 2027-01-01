<?php

namespace App\Services\Vtu;

use App\Contracts\Integrations\VtuProviderInterface;
use App\Exceptions\VtuProviderException;

/**
 * Safe fail-closed default VTU provider used until a real upstream vendor adapter is selected.
 */
class NullVtuProvider implements VtuProviderInterface
{
    public function providerName(): string
    {
        return 'null';
    }

    public function purchaseAirtime(
        string $network,
        string $phone,
        int $amountKobo,
        string $reference,
        array $options = [],
    ): array {
        throw new VtuProviderException(
            'No VTU provider driver is currently configured.',
            isUncertain: false,
            httpStatus: 503,
        );
    }

    public function purchaseData(
        string $network,
        string $phone,
        string $planCode,
        string $reference,
        array $options = [],
    ): array {
        throw new VtuProviderException(
            'No VTU provider driver is currently configured.',
            isUncertain: false,
            httpStatus: 503,
        );
    }

    public function queryTransactionStatus(string $reference): array
    {
        throw new VtuProviderException(
            'No VTU provider driver is currently configured.',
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
