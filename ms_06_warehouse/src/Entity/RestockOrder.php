<?php
declare(strict_types=1);

namespace Warehouse\Entity;

use DateTimeImmutable;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'warehouse_restock_orders')]
class RestockOrder
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 128)]
    public string $id;

    #[ORM\Column(name: 'warehouse_id', type: 'string', length: 36)]
    public string $warehouseId;

    #[ORM\Column(name: 'retail_id', type: 'string', length: 128)]
    public string $retailId;

    #[ORM\Column(type: 'string', length: 32)]
    public string $status;

    #[ORM\Column(name: 'rejection_reason', type: 'string', length: 500, nullable: true)]
    public ?string $rejectionReason = null;

    #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
    public DateTimeImmutable $createdAt;

    #[ORM\Column(name: 'updated_at', type: 'datetime_immutable')]
    public DateTimeImmutable $updatedAt;

    public function __construct(string $id, string $warehouseId, string $retailId, string $status)
    {
        $this->id = $id;
        $this->warehouseId = $warehouseId;
        $this->retailId = $retailId;
        $this->status = $status;
        $this->createdAt = new DateTimeImmutable();
        $this->updatedAt = $this->createdAt;
    }
}
