<?php
declare(strict_types=1);

namespace Supplier\Entity;

use DateTimeImmutable;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'processed_events')]
class ProcessedEvent
{
    public function __construct(
        #[ORM\Id]
        #[ORM\Column(name: 'event_id', type: 'string', length: 128)]
        private string $eventId,
        #[ORM\Column(name: 'event_type', type: 'string', length: 100)]
        private string $eventType,
        #[ORM\Column(name: 'processed_at', type: 'datetime_immutable')]
        private ?DateTimeImmutable $processedAt = null,
    ) {
        $this->processedAt ??= new DateTimeImmutable();
    }
}
