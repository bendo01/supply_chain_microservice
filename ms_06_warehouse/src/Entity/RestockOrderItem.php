<?php
declare(strict_types=1);

namespace Warehouse\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'warehouse_restock_order_items')]
class RestockOrderItem
{
    #[ORM\Id]
    #[ORM\Column(name: 'restock_order_id', type: 'string', length: 128)]
    public string $restockOrderId;

    #[ORM\Id]
    #[ORM\Column(name: 'product_id', type: 'string', length: 128)]
    public string $productId;

    #[ORM\Column(type: 'integer')]
    public int $quantity;

    public function __construct(string $restockOrderId, string $productId, int $quantity)
    {
        $this->restockOrderId = $restockOrderId;
        $this->productId = $productId;
        $this->quantity = $quantity;
    }
}
