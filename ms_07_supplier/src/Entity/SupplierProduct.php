<?php
declare(strict_types=1);

namespace Supplier\Entity;

use DateTimeImmutable;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(
    name: 'supplier_products',
    uniqueConstraints: [new ORM\UniqueConstraint(name: 'uq_supplier_product', columns: ['supplier_id', 'commodity_id'])],
    indexes: [new ORM\Index(name: 'idx_supplier_product_commodity', columns: ['commodity_id'])]
)]
class SupplierProduct
{
    public function __construct(
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36, options: ['fixed' => true])]
        private string $id,
        #[ORM\ManyToOne(targetEntity: Supplier::class, inversedBy: 'products')]
        #[ORM\JoinColumn(name: 'supplier_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
        private Supplier $supplier,
        #[ORM\Column(name: 'commodity_id', type: 'string', length: 128)]
        private string $commodityId,
        #[ORM\Column(type: 'decimal', precision: 14, scale: 2)]
        private string $price,
        #[ORM\Column(name: 'lead_time_days', type: 'integer')]
        private int $leadTimeDays,
        #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
        private ?DateTimeImmutable $createdAt = null,
        #[ORM\Column(name: 'updated_at', type: 'datetime_immutable')]
        private ?DateTimeImmutable $updatedAt = null,
    ) {
        $now = new DateTimeImmutable();
        $this->createdAt ??= $now;
        $this->updatedAt ??= $now;
    }

    public function getId(): string { return $this->id; }
    public function getSupplier(): Supplier { return $this->supplier; }
    public function getCommodityId(): string { return $this->commodityId; }
    public function getPrice(): string { return $this->price; }
    public function getLeadTimeDays(): int { return $this->leadTimeDays; }
    public function getCreatedAt(): DateTimeImmutable { return $this->createdAt; }
    public function getUpdatedAt(): DateTimeImmutable { return $this->updatedAt; }

    public function setCommodityId(string $commodityId): void { $this->commodityId = $commodityId; $this->touch(); }
    public function setPrice(string $price): void { $this->price = $price; $this->touch(); }
    public function setLeadTimeDays(int $leadTimeDays): void { $this->leadTimeDays = $leadTimeDays; $this->touch(); }

    private function touch(): void
    {
        $this->updatedAt = new DateTimeImmutable();
    }
}
