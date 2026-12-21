<?php
declare(strict_types=1);

namespace Warehouse\Entity;

use DateTimeImmutable;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'goods_receipts')]
class GoodsReceipt
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $id;

    #[ORM\Column(name: 'purchase_request_id', type: 'string', length: 36)]
    public string $purchaseRequestId;

    #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
    public DateTimeImmutable $createdAt;

    public function __construct(string $id, string $purchaseRequestId)
    {
        $this->id = $id;
        $this->purchaseRequestId = $purchaseRequestId;
        $this->createdAt = new DateTimeImmutable();
    }
}
