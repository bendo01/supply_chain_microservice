<?php
declare(strict_types=1);

namespace Supplier\Entity;

use DateTimeImmutable;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(
    name: 'outbox_events',
    indexes: [new ORM\Index(name: 'idx_outbox_pending', columns: ['status', 'available_at', 'locked_until'])]
)]
class OutboxEvent
{
    public function __construct(
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36, options: ['fixed' => true])]
        private string $id,
        #[ORM\Column(name: 'event_type', type: 'string', length: 100)]
        private string $eventType,
        #[ORM\Column(type: 'json')]
        private array $payload,
        #[ORM\Column(type: 'string', length: 7, columnDefinition: "ENUM('PENDING', 'SENT')")]
        private string $status = 'PENDING',
        #[ORM\Column(type: 'integer')]
        private int $attempts = 0,
        #[ORM\Column(name: 'available_at', type: 'datetime_immutable')]
        private ?DateTimeImmutable $availableAt = null,
        #[ORM\Column(name: 'locked_until', type: 'datetime_immutable', nullable: true)]
        private ?DateTimeImmutable $lockedUntil = null,
        #[ORM\Column(name: 'last_error', type: 'string', length: 1000, nullable: true)]
        private ?string $lastError = null,
        #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
        private ?DateTimeImmutable $createdAt = null,
        #[ORM\Column(name: 'sent_at', type: 'datetime_immutable', nullable: true)]
        private ?DateTimeImmutable $sentAt = null,
    ) {
        $now = new DateTimeImmutable();
        $this->availableAt ??= $now;
        $this->createdAt ??= $now;
    }
}
