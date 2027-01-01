<?php

namespace App\Exceptions;

use RuntimeException;
use Throwable;

class VtuProviderException extends RuntimeException
{
    /**
     * @param  bool  $isUncertain  True when delivery status is unknown (e.g., timeout, network drop, 5xx)
     *                             and must NOT trigger an automatic refund. False only for confirmed
     *                             failures where fulfillment definitely did not occur.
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
