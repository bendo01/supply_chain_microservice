<?php
declare(strict_types=1);

namespace Warehouse\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'purchase_request_items')]
class PurchaseRequestItem
{
    #[ORM\Id]
    #[ORM\Column(name: 'purchase_request_id', type: 'string', length: 36)]
    public string $purchaseRequestId;

    #[ORM\Id]
    #[ORM\Column(name: 'warehouse_id', type: 'string', length: 36)]
    public string $warehouseId;

    #[ORM\Id]
    #[ORM\Column(name: 'product_id', type: 'string', length: 128)]
    public string $productId;

    #[ORM\Column(type: 'integer')]
    public int $quantity;

    #[ORM\Column(name: 'received_quantity', type: 'integer')]
    public int $receivedQuantity = 0;

    public function __construct(string $purchaseRequestId, string $warehouseId, string $productId, int $quantity)
    {
        $this->purchaseRequestId = $purchaseRequestId;
        $this->warehouseId = $warehouseId;
        $this->productId = $productId;
        $this->quantity = $quantity;
    }
}
