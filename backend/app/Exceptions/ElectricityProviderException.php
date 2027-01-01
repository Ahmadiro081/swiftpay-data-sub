<?php

namespace App\Exceptions;

use RuntimeException;
use Throwable;

class ElectricityProviderException extends RuntimeException
{
    /**
     * @param  bool  $isUncertain  True when vending outcome is unknown (timeout, network drop, 5xx)
     *                             and must NOT trigger an automatic refund. False only for confirmed
     *                             pre-fulfillment failures where electricity was definitely not vended.
     */
    public function __construct(
        string $message,
        public readonly bool $isUncertain = true,
        public readonly ?int $httpStatus = null,
        public readonly ?string $providerReference = null,
        ?Throwable $previous = null,
    ) {
        parent::__construct($message, 0, $previous);
    }
}
