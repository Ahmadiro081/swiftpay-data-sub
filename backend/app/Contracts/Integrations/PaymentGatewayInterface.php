<?php

namespace App\Contracts\Integrations;

interface PaymentGatewayInterface
{
    public function gatewayName(): string;

    /**
     * Initialize a server-side wallet funding payment transaction.
     *
     * @param  array<string, mixed>  $metadata
     * @return array{reference: string, authorization_url: string, access_code: string, raw: array<string, mixed>}
     */
    public function initializeTransaction(
        string $email,
        int $amountKobo,
        string $reference,
        array $metadata = [],
        ?string $callbackUrl = null,
    ): array;

    /**
     * Verify a payment transaction server-side before crediting a wallet.
     *
     * @return array{
     *     reference: string,
     *     status: string,
     *     amount_kobo: int,
     *     currency: string,
     *     channel: ?string,
     *     gateway_response: ?string,
     *     paid_at: ?string,
     *     customer_email: ?string,
     *     raw: array<string, mixed>
     * }
     */
    public function verifyTransaction(string $reference): array;

    /**
     * Validate a raw webhook payload against its cryptographic signature header.
     */
    public function isValidWebhookSignature(string $rawPayload, ?string $signature): bool;
}
