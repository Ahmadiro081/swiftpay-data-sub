<?php

namespace App\Contracts\Integrations;

interface ElectricityProviderInterface
{
    public const OUTCOME_SUCCESS = 'success';
    public const OUTCOME_PENDING = 'pending';
    public const OUTCOME_FAILED = 'failed';

    public const METER_TYPE_PREPAID = 'prepaid';
    public const METER_TYPE_POSTPAID = 'postpaid';

    public function providerName(): string;

    /**
     * Validate a DisCo meter or postpaid account number before purchase.
     *
     * @return array<string, mixed>
     */
    public function verifyMeter(string $discoCode, string $meterNumber, string $meterType): array;

    /**
     * Vend a prepaid electricity token or pay a postpaid electricity bill.
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    public function vendElectricity(
        string $discoCode,
        string $meterNumber,
        string $meterType,
        int $amountKobo,
        string $reference,
        array $options = [],
    ): array;

    /**
     * Query the delivery status of a previously submitted electricity transaction.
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
