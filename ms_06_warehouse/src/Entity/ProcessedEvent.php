<?php
declare(strict_types=1);

namespace Warehouse\Entity;

use DateTimeImmutable;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'processed_events')]
class ProcessedEvent
{
    #[ORM\Id]
    #[ORM\Column(name: 'event_id', type: 'string', length: 128)]
    public string $eventId;

    #[ORM\Column(name: 'event_type', type: 'string', length: 100)]
    public string $eventType;

    #[ORM\Column(name: 'processed_at', type: 'datetime_immutable')]
    public DateTimeImmutable $processedAt;

    public function __construct(string $eventId, string $eventType)
    {
        $this->eventId = $eventId;
        $this->eventType = $eventType;
        $this->processedAt = new DateTimeImmutable();
    }
}
