<?php

namespace App\Contracts\Integrations;

interface CableTvProviderInterface
{
    public const OUTCOME_SUCCESS = 'success';
    public const OUTCOME_PENDING = 'pending';
    public const OUTCOME_FAILED = 'failed';

    public const SUBSCRIPTION_RENEW = 'renew';
    public const SUBSCRIPTION_CHANGE = 'change';

    public function providerName(): string;

    /**
     * Validate a DStv, GOtv, or StarTimes smartcard / IUC number before purchase.
     *
     * @return array<string, mixed>
     */
    public function verifySmartcard(string $providerCode, string $smartcardNumber): array;

    /**
     * Vend a Cable TV bouquet subscription or renewal.
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    public function vendSubscription(
        string $providerCode,
        string $smartcardNumber,
        string $bouquetCode,
        int $amountKobo,
        string $reference,
        array $options = [],
    ): array;

    /**
     * Query the delivery status of a previously submitted Cable TV subscription transaction.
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
