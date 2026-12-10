<?php
declare(strict_types=1);

namespace Supplier\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(
    name: 'purchase_order_items',
    indexes: [
        new ORM\Index(name: 'idx_po_items_order', columns: ['purchase_order_id']),
        new ORM\Index(name: 'idx_po_items_warehouse', columns: ['warehouse_id']),
    ]
)]
class PurchaseOrderItem
{
    public function __construct(
        #[ORM\Id]
        #[ORM\Column(type: 'string', length: 36, options: ['fixed' => true])]
        private string $id,
        #[ORM\ManyToOne(targetEntity: PurchaseOrder::class, inversedBy: 'items')]
        #[ORM\JoinColumn(name: 'purchase_order_id', referencedColumnName: 'id', nullable: false, onDelete: 'CASCADE')]
        private PurchaseOrder $purchaseOrder,
        #[ORM\Column(name: 'commodity_id', type: 'string', length: 128)]
        private string $commodityId,
        #[ORM\Column(name: 'warehouse_id', type: 'string', length: 36, nullable: true, options: ['fixed' => true])]
        private ?string $warehouseId,
        #[ORM\Column(type: 'integer')]
        private int $quantity,
        #[ORM\Column(name: 'unit_price', type: 'decimal', precision: 14, scale: 2)]
        private string $unitPrice,
    ) {
    }

    public function getId(): string { return $this->id; }
    public function getPurchaseOrder(): PurchaseOrder { return $this->purchaseOrder; }
    public function getCommodityId(): string { return $this->commodityId; }
    public function getWarehouseId(): ?string { return $this->warehouseId; }
    public function getQuantity(): int { return $this->quantity; }
    public function getUnitPrice(): string { return $this->unitPrice; }
}
