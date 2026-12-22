<?php
declare(strict_types=1);

namespace Warehouse\Entity;

use DateTimeImmutable;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'warehouses')]
class Warehouse
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $id;

    #[ORM\Column(type: 'string', length: 64, unique: true)]
    public string $code;

    #[ORM\Column(type: 'string', length: 150)]
    public string $name;

    #[ORM\Column(type: 'string', length: 500, nullable: true)]
    public ?string $address;

    #[ORM\Column(name: 'is_active', type: 'boolean')]
    public bool $isActive = true;

    #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
    public DateTimeImmutable $createdAt;

    #[ORM\Column(name: 'updated_at', type: 'datetime_immutable')]
    public DateTimeImmutable $updatedAt;

    public function __construct(string $id, string $code, string $name, ?string $address)
    {
        $this->id = $id;
        $this->code = $code;
        $this->name = $name;
        $this->address = $address;
        $this->createdAt = new DateTimeImmutable();
        $this->updatedAt = $this->createdAt;
    }
}
