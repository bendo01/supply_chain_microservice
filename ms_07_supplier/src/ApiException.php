<?php
declare(strict_types=1);

namespace Supplier;

final class ApiException extends \RuntimeException
{
    public function __construct(
        public readonly int $status,
        string $message,
        int $code = 0,
        ?\Throwable $previous = null
    )
    {
        parent::__construct($message, $code, $previous);
    }
}
