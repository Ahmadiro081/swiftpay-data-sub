<?php

namespace App\Services\CableTv;

use App\Contracts\Integrations\CableTvProviderInterface;
use App\Exceptions\CableTvProviderException;

/**
 * Fail-closed default Cable TV provider used until a real upstream vendor adapter is configured.
 */
class NullCableTvProvider implements CableTvProviderInterface
{
    public function providerName(): string
    {
        return 'null';
    }

    public function verifySmartcard(string $providerCode, string $smartcardNumber): array
    {
        throw new CableTvProviderException(
            'No Cable TV provider driver is currently configured.',
            isUncertain: false,
            httpStatus: 503,
        );
    }

    public function vendSubscription(
        string $providerCode,
        string $smartcardNumber,
        string $bouquetCode,
        int $amountKobo,
        string $reference,
        array $options = [],
    ): array {
        throw new CableTvProviderException(
            'No Cable TV provider driver is currently configured.',
            isUncertain: false,
            httpStatus: 503,
        );
    }

    public function queryTransactionStatus(string $reference): array
    {
        throw new CableTvProviderException(
            'No Cable TV provider driver is currently configured.',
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
