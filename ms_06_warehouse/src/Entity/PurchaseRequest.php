<?php
declare(strict_types=1);

namespace Warehouse\Entity;

use DateTimeImmutable;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'purchase_requests')]
class PurchaseRequest
{
    #[ORM\Id]
    #[ORM\Column(type: 'string', length: 36)]
    public string $id;

    #[ORM\Column(name: 'po_id', type: 'string', length: 128, unique: true, nullable: true)]
    public ?string $poId = null;

    #[ORM\Column(name: 'supplier_id', type: 'string', length: 128)]
    public string $supplierId;

    #[ORM\Column(type: 'string', length: 32)]
    public string $status;

    #[ORM\Column(name: 'created_at', type: 'datetime_immutable')]
    public DateTimeImmutable $createdAt;

    #[ORM\Column(name: 'updated_at', type: 'datetime_immutable')]
    public DateTimeImmutable $updatedAt;

    public function __construct(string $id, string $supplierId, string $status)
    {
        $this->id = $id;
        $this->supplierId = $supplierId;
        $this->status = $status;
        $this->createdAt = new DateTimeImmutable();
        $this->updatedAt = $this->createdAt;
    }
}
