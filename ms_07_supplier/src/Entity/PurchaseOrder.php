<?php
declare(strict_types=1);

namespace Supplier\Entity;

use DateTimeImmutable;
use Doctrine\Common\Collections\ArrayCollection;
use Doctrine\Common\Collections\Collection;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(
    name: 'purchase_orders',
    indexes: [new ORM\Index(name: 'idx_purchase_orders_supplier_status', columns: ['supplier_id', 'status', 'created_at'])]
)]
class PurchaseOrder
{
    /** @var Collection<int, PurchaseOrderItem> */
    #[ORM\OneToMany(mappedBy: 'purchaseOrder', targetEntity: PurchaseOrderItem::class, cascade: ['persist'])]
    private Collection $items;

    public function __construct(
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36, options: ['fixed' => true])]
        private string $id,
        #[ORM\Column(name: 'po_number', type: 'string', length: 64, unique: true)]
        private string $poNumber,
        #[ORM\ManyToOne(targetEntity: Supplier::class)]
        #[ORM\JoinColumn(name: 'supplier_id', referencedColumnName: 'id', nullable: false, onDelete: 'RESTRICT')]
        private Supplier $supplier,
        #[ORM\Column(name: 'warehouse_id', type: 'string', length: 36, nullable: true, options: ['fixed' => true])]
        private ?string $warehouseId,
        #[ORM\Column(name: 'purchase_request_id', type: 'string', length: 128, unique: true)]
        private string $purchaseRequestId,
        #[ORM\Column(
            type: 'string',
            length: 9,
            columnDefinition: "ENUM('CREATED', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED')"
        )]
        private string $status,
        #[ORM\Column(type: 'decimal', precision: 14, scale: 2)]
        private string $total = '0.00',
        #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
        private ?DateTimeImmutable $createdAt = null,
        #[ORM\Column(name: 'updated_at', type: 'datetime_immutable')]
        private ?DateTimeImmutable $updatedAt = null,
    ) {
        $now = new DateTimeImmutable();
        $this->createdAt ??= $now;
        $this->updatedAt ??= $now;
        $this->items = new ArrayCollection();
    }

    public function getId(): string { return $this->id; }
    public function getPoNumber(): string { return $this->poNumber; }
    public function getSupplier(): Supplier { return $this->supplier; }
    public function getWarehouseId(): ?string { return $this->warehouseId; }
    public function getPurchaseRequestId(): string { return $this->purchaseRequestId; }
    public function getStatus(): string { return $this->status; }
    public function getTotal(): string { return $this->total; }
    public function getCreatedAt(): DateTimeImmutable { return $this->createdAt; }
    public function getUpdatedAt(): DateTimeImmutable { return $this->updatedAt; }

    /** @return Collection<int, PurchaseOrderItem> */
    public function getItems(): Collection { return $this->items; }

    public function addItem(PurchaseOrderItem $item): void
    {
        $this->items->add($item);
    }

    public function setStatus(string $status): void
    {
        $this->status = $status;
        $this->updatedAt = new DateTimeImmutable();
    }

    public function setTotal(string $total): void
    {
        $this->total = $total;
        $this->updatedAt = new DateTimeImmutable();
    }
}
