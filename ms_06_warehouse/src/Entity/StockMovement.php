<?php
declare(strict_types=1);

namespace Warehouse\Entity;

use DateTimeImmutable;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'stock_movements')]
class StockMovement
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $id;

    #[ORM\Column(name: 'warehouse_id', type: 'string', length: 36)]
    public string $warehouseId;

    #[ORM\Column(name: 'product_id', type: 'string', length: 128)]
    public string $productId;

    #[ORM\Column(name: 'movement_type', type: 'string', length: 20)]
    public string $movementType;

    #[ORM\Column(type: 'integer')]
    public int $quantity;

    #[ORM\Column(name: 'reference_type', type: 'string', length: 40)]
    public string $referenceType;

    #[ORM\Column(name: 'reference_id', type: 'string', length: 128)]
    public string $referenceId;

    #[ORM\Column(name: 'quantity_before', type: 'integer')]
    public int $quantityBefore;

    #[ORM\Column(name: 'quantity_after', type: 'integer')]
    public int $quantityAfter;

    #[ORM\Column(name: 'reserved_before', type: 'integer')]
    public int $reservedBefore;

    #[ORM\Column(name: 'reserved_after', type: 'integer')]
    public int $reservedAfter;

    #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
    public DateTimeImmutable $createdAt;

    public function __construct(
        string $id,
        string $warehouseId,
        string $productId,
        string $movementType,
        int $quantity,
        string $referenceType,
        string $referenceId,
        int $quantityBefore,
        int $quantityAfter,
        int $reservedBefore,
        int $reservedAfter
    ) {
        $this->id = $id;
        $this->warehouseId = $warehouseId;
        $this->productId = $productId;
        $this->movementType = $movementType;
        $this->quantity = $quantity;
        $this->referenceType = $referenceType;
        $this->referenceId = $referenceId;
        $this->quantityBefore = $quantityBefore;
        $this->quantityAfter = $quantityAfter;
        $this->reservedBefore = $reservedBefore;
        $this->reservedAfter = $reservedAfter;
        $this->createdAt = new DateTimeImmutable();
    }
}
