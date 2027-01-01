<?php

namespace App\Contracts\Integrations;

interface EducationPinProviderInterface
{
    public const OUTCOME_SUCCESS = 'success';
    public const OUTCOME_PENDING = 'pending';
    public const OUTCOME_FAILED = 'failed';

    public function providerName(): string;

    /**
     * Purchase WAEC, NECO, or JAMB PINs / e-PINs from the upstream provider.
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    public function purchasePin(
        string $examBody,
        string $productCode,
        int $quantity,
        string $reference,
        array $options = [],
    ): array;

    /**
     * Query the delivery status of a previously submitted Education PIN transaction.
     *
     * @return array<string, mixed>
     */
    public function queryTransactionStatus(string $reference): array;

    public function supportsBalanceEnquiry(): bool;

    /**
     * @return array{balance_kobo: int, currency: string}|null
     */
    public function getBalance(): ?array;
}
