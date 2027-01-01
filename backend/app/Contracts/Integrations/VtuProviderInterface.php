<?php

namespace App\Contracts\Integrations;

interface VtuProviderInterface
{
    public const OUTCOME_SUCCESS = 'success';
    public const OUTCOME_PENDING = 'pending';
    public const OUTCOME_FAILED = 'failed';

    public function providerName(): string;

    /**
     * Purchase airtime through the configured upstream VTU provider.
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    public function purchaseAirtime(
        string $network,
        string $phone,
        int $amountKobo,
        string $reference,
        array $options = [],
    ): array;

    /**
     * Purchase a mobile data bundle through the configured upstream VTU provider.
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    public function purchaseData(
        string $network,
        string $phone,
        string $planCode,
        string $reference,
        array $options = [],
    ): array;

    /**
     * Query an order's delivery status from the upstream VTU provider.
     *
     * @return array<string, mixed>
     */
    public function queryTransactionStatus(string $reference): array;

    /**
     * Indicate whether this provider supports upstream wallet balance enquiries.
     */
    public function supportsBalanceEnquiry(): bool;

    /**
     * Query upstream provider balance when supported, or return null if unsupported.
     *
     * @return array{balance_kobo: int, currency: string}|null
     */
    public function getBalance(): ?array;
}
