<?php
declare(strict_types=1);

namespace Supplier\Entity;

use DateTimeImmutable;
use Doctrine\Common\Collections\ArrayCollection;
use Doctrine\Common\Collections\Collection;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'suppliers')]
class Supplier
{
    /** @var Collection<int, SupplierProduct> */
    #[ORM\OneToMany(mappedBy: 'supplier', targetEntity: SupplierProduct::class)]
    private Collection $products;

    public function __construct(
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36, options: ['fixed' => true])]
        private string $id,
        #[ORM\Column(type: 'string', length: 64, unique: true)]
        private string $code,
        #[ORM\Column(type: 'string', length: 150)]
        private string $name,
        #[ORM\Column(type: 'string', length: 255, nullable: true)]
        private ?string $contact,
        #[ORM\Column(type: 'text', nullable: true)]
        private ?string $address,
        #[ORM\Column(name: 'is_active', type: 'boolean')]
        private bool $active = true,
        #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
        private ?DateTimeImmutable $createdAt = null,
        #[ORM\Column(name: 'updated_at', type: 'datetime_immutable')]
        private ?DateTimeImmutable $updatedAt = null,
    ) {
        $now = new DateTimeImmutable();
        $this->createdAt ??= $now;
        $this->updatedAt ??= $now;
        $this->products = new ArrayCollection();
    }

    public function getId(): string { return $this->id; }
    public function getCode(): string { return $this->code; }
    public function getName(): string { return $this->name; }
    public function getContact(): ?string { return $this->contact; }
    public function getAddress(): ?string { return $this->address; }
    public function isActive(): bool { return $this->active; }
    public function getCreatedAt(): DateTimeImmutable { return $this->createdAt; }
    public function getUpdatedAt(): DateTimeImmutable { return $this->updatedAt; }

    public function setCode(string $code): void { $this->code = $code; $this->touch(); }
    public function setName(string $name): void { $this->name = $name; $this->touch(); }
    public function setContact(?string $contact): void { $this->contact = $contact; $this->touch(); }
    public function setAddress(?string $address): void { $this->address = $address; $this->touch(); }
    public function setActive(bool $active): void { $this->active = $active; $this->touch(); }

    private function touch(): void
    {
        $this->updatedAt = new DateTimeImmutable();
    }
}
