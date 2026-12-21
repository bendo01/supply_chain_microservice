<?php
declare(strict_types=1);

namespace Warehouse\Entity;

use DateTimeImmutable;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'outbox_events')]
class OutboxEvent
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $id;

    #[ORM\Column(name: 'event_type', type: 'string', length: 100)]
    public string $eventType;

    #[ORM\Column(type: 'json')]
    public array $payload;

    #[ORM\Column(type: 'string', length: 16)]
    public string $status = 'PENDING';

    #[ORM\Column(type: 'integer')]
    public int $attempts = 0;

    #[ORM\Column(name: 'available_at', type: 'datetime_immutable')]
    public DateTimeImmutable $availableAt;

    #[ORM\Column(name: 'locked_until', type: 'datetime_immutable', nullable: true)]
    public ?DateTimeImmutable $lockedUntil = null;

    #[ORM\Column(name: 'last_error', type: 'string', length: 1000, nullable: true)]
    public ?string $lastError = null;

    #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
    public DateTimeImmutable $createdAt;

    #[ORM\Column(name: 'sent_at', type: 'datetime_immutable', nullable: true)]
    public ?DateTimeImmutable $sentAt = null;

    public function __construct(string $id, string $eventType, array $payload)
    {
        $this->id = $id;
        $this->eventType = $eventType;
        $this->payload = $payload;
        $this->availableAt = new DateTimeImmutable();
        $this->createdAt = $this->availableAt;
    }
}
