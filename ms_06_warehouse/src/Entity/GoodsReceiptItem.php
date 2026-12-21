<?php
declare(strict_types=1);

namespace Warehouse\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'goods_receipt_items')]
class GoodsReceiptItem
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    public ?int $id = null;

    #[ORM\Column(name: 'goods_receipt_id', type: 'string', length: 36)]
    public string $goodsReceiptId;

    #[ORM\Column(name: 'warehouse_id', type: 'string', length: 36)]
    public string $warehouseId;

    #[ORM\Column(name: 'product_id', type: 'string', length: 128)]
    public string $productId;

    #[ORM\Column(type: 'integer')]
    public int $quantity;

    public function __construct(string $goodsReceiptId, string $warehouseId, string $productId, int $quantity)
    {
        $this->goodsReceiptId = $goodsReceiptId;
        $this->warehouseId = $warehouseId;
        $this->productId = $productId;
        $this->quantity = $quantity;
    }
}
