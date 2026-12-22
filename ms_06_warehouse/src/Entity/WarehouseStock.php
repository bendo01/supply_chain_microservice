<?php
declare(strict_types=1);

namespace Warehouse\Entity;

use DateTimeImmutable;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'warehouse_stocks')]
class WarehouseStock
{
    #[ORM\Id]
    #[ORM\Column(name: 'warehouse_id', type: 'string', length: 36)]
    public string $warehouseId;

    #[ORM\Id]
    #[ORM\Column(name: 'product_id', type: 'string', length: 128)]
    public string $productId;

    #[ORM\Column(type: 'integer')]
    public int $quantity = 0;

    #[ORM\Column(type: 'integer')]
    public int $reserved = 0;

    #[ORM\Column(name: 'min_stock', type: 'integer')]
    public int $minStock = 0;

    #[ORM\Column(name: 'updated_at', type: 'datetime_immutable')]
    public DateTimeImmutable $updatedAt;

    public function __construct(string $warehouseId, string $productId)
    {
        $this->warehouseId = $warehouseId;
        $this->productId = $productId;
        $this->updatedAt = new DateTimeImmutable();
    }
}
