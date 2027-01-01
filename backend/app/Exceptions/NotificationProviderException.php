<?php

namespace App\Exceptions;

use RuntimeException;
use Throwable;

class NotificationProviderException extends RuntimeException
{
    public function __construct(
        string $message,
        public readonly bool $isRetryable = true,
        public readonly string $errorCode = 'provider_error',
        public readonly ?int $httpStatus = null,
        public readonly ?string $providerMessageId = null,
        ?Throwable $previous = null,
    ) {
        parent::__construct($message, 0, $previous);
    }
}
