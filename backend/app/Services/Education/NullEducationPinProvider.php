<?php

namespace App\Services\Education;

use App\Contracts\Integrations\EducationPinProviderInterface;
use App\Exceptions\EducationPinProviderException;

/**
 * Fail-closed default Education PIN provider used until an upstream vendor adapter is selected.
 */
class NullEducationPinProvider implements EducationPinProviderInterface
{
    public function providerName(): string
    {
        return 'null';
    }

    public function purchasePin(
        string $examBody,
        string $productCode,
        int $quantity,
        string $reference,
        array $options = [],
    ): array {
        throw new EducationPinProviderException(
            'No Education PIN provider driver is currently configured.',
            isUncertain: false,
            httpStatus: 503,
        );
    }

    public function queryTransactionStatus(string $reference): array
    {
        throw new EducationPinProviderException(
            'No Education PIN provider driver is currently configured.',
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
