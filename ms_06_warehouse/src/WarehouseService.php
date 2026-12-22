<?php
declare(strict_types=1);

namespace Warehouse;

use DateTimeImmutable;
use Doctrine\DBAL\Exception\ForeignKeyConstraintViolationException;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\ORM\EntityManagerInterface;
use Throwable;
use Warehouse\Entity\GoodsReceipt;
use Warehouse\Entity\GoodsReceiptItem;
use Warehouse\Entity\OutboxEvent;
use Warehouse\Entity\PurchaseRequest;
use Warehouse\Entity\PurchaseRequestItem;
use Warehouse\Entity\RestockOrder;
use Warehouse\Entity\RestockOrderItem;
use Warehouse\Entity\StockMovement;
use Warehouse\Entity\Warehouse as WarehouseEntity;
use Warehouse\Entity\WarehouseStock;

final class WarehouseService
{
    public function __construct(private readonly EntityManagerInterface $db)
    {
    }

    public function listWarehouses(): array
    {
        $rows = $this->db->createQueryBuilder()
            ->select(
                'w.id AS id',
                'w.code AS code',
                'w.name AS name',
                'w.address AS address',
                'w.isActive AS is_active',
                'w.createdAt AS created_at',
                'w.updatedAt AS updated_at'
            )
            ->from(WarehouseEntity::class, 'w')
            ->orderBy('w.name', 'ASC')
            ->getQuery()
            ->getArrayResult();
        foreach ($rows as &$row) {
            $row['is_active'] = (int) $row['is_active'];
            $row['created_at'] = $this->dateValue($row['created_at']);
            $row['updated_at'] = $this->dateValue($row['updated_at']);
        }
        return $rows;
    }

    public function getWarehouse(string $id): array
    {
        $warehouse = $this->db->find(WarehouseEntity::class, $id);
        if (!$warehouse instanceof WarehouseEntity) {
            throw new ApiException(404, 'Warehouse not found');
        }
        return $this->warehouseArray($warehouse);
    }

    public function createWarehouse(array $input): array
    {
        $warehouse = new WarehouseEntity(
            $this->uuid(),
            $this->requiredString($input, 'code'),
            $this->requiredString($input, 'name'),
            $this->optionalString($input, 'address')
        );
        try {
            $this->transaction(function () use ($warehouse): void {
                $this->db->persist($warehouse);
            });
        } catch (UniqueConstraintViolationException) {
            throw new ApiException(409, 'Warehouse code already exists');
        }
        return $this->getWarehouse($warehouse->id);
    }

    public function updateWarehouse(string $id, array $input): array
    {
        $warehouse = $this->db->find(WarehouseEntity::class, $id);
        if (!$warehouse instanceof WarehouseEntity) {
            throw new ApiException(404, 'Warehouse not found');
        }
        $changed = false;
        foreach (['code', 'name', 'address', 'is_active'] as $field) {
            if (!array_key_exists($field, $input)) {
                continue;
            }
            $changed = true;
            if ($field === 'is_active') {
                if (!is_bool($input[$field])) {
                    throw new ApiException(422, 'is_active must be a boolean');
                }
                $warehouse->isActive = $input[$field];
            } elseif ($field === 'address') {
                $warehouse->address = $this->optionalString($input, $field);
            } else {
                $warehouse->{$field} = $this->requiredString($input, $field);
            }
        }
        if (!$changed) {
            throw new ApiException(422, 'At least one warehouse field must be provided');
        }
        $warehouse->updatedAt = new DateTimeImmutable();
        try {
            $this->transaction(static function (): void {
            });
        } catch (UniqueConstraintViolationException) {
            throw new ApiException(409, 'Warehouse code already exists');
        }
        return $this->getWarehouse($id);
    }

    public function deleteWarehouse(string $id): void
    {
        $warehouse = $this->db->find(WarehouseEntity::class, $id);
        if (!$warehouse instanceof WarehouseEntity) {
            throw new ApiException(404, 'Warehouse not found');
        }
        try {
            $this->transaction(function () use ($warehouse): void {
                $this->db->remove($warehouse);
            });
        } catch (ForeignKeyConstraintViolationException) {
            throw new ApiException(409, 'Warehouse is referenced by stock or order records');
        }
    }

    public function listStocks(array $filters): array
    {
        $query = $this->db->createQueryBuilder()
            ->select(
                's.warehouseId AS warehouse_id',
                'w.code AS warehouse_code',
                'w.name AS warehouse_name',
                's.productId AS product_id',
                's.quantity AS quantity',
                's.reserved AS reserved',
                's.minStock AS min_stock',
                '(s.quantity - s.reserved) AS available',
                's.updatedAt AS updated_at'
            )
            ->from(WarehouseStock::class, 's')
            ->join(WarehouseEntity::class, 'w', 'WITH', 'w.id = s.warehouseId')
            ->orderBy('w.name', 'ASC')
            ->addOrderBy('s.productId', 'ASC');
        if (!empty($filters['warehouse_id'])) {
            $query->andWhere('s.warehouseId = :warehouseId')->setParameter('warehouseId', $filters['warehouse_id']);
        }
        if (!empty($filters['product_id'])) {
            $query->andWhere('s.productId = :productId')->setParameter('productId', $filters['product_id']);
        }
        $rows = $query->getQuery()->getArrayResult();
        foreach ($rows as &$row) {
            $row['updated_at'] = $this->dateValue($row['updated_at']);
        }
        return $rows;
    }

    public function adjustStock(array $input): array
    {
        $warehouseId = $this->requiredString($input, 'warehouse_id');
        $productId = $this->requiredString($input, 'product_id');
        $delta = array_key_exists('quantity_delta', $input) ? $this->integer($input, 'quantity_delta') : 0;
        if ($delta === 0 && !array_key_exists('min_stock', $input)) {
            throw new ApiException(422, 'Provide a non-zero quantity_delta or min_stock');
        }
        $reason = $delta !== 0 ? $this->requiredString($input, 'reason') : 'Minimum stock update';
        $minStock = array_key_exists('min_stock', $input) ? $this->integer($input, 'min_stock') : null;
        if ($minStock !== null && $minStock < 0) {
            throw new ApiException(422, 'min_stock must be zero or greater');
        }

        $result = [];
        $this->transaction(function () use ($warehouseId, $productId, $delta, $reason, $minStock, &$result): void {
            $this->assertActiveWarehouse($warehouseId);
            $stock = $this->stock($warehouseId, $productId);
            $newQuantity = $stock->quantity + $delta;
            if ($newQuantity < $stock->reserved) {
                throw new ApiException(409, 'Adjustment would reduce quantity below the reserved amount');
            }
            $stock->quantity = $newQuantity;
            $stock->minStock = $minStock ?? $stock->minStock;
            $stock->updatedAt = new DateTimeImmutable();
            if ($delta !== 0) {
                $this->movement(
                    $warehouseId,
                    $productId,
                    $delta > 0 ? 'IN' : 'OUT',
                    abs($delta),
                    'ADJUSTMENT',
                    $reason,
                    $newQuantity - $delta,
                    $newQuantity,
                    $stock->reserved,
                    $stock->reserved
                );
            }
            $result = $this->stockArray($stock);
        });
        return $result;
    }

    public function listMovements(array $filters): array
    {
        $query = $this->db->createQueryBuilder()
            ->select(
                'm.id AS id',
                'm.warehouseId AS warehouse_id',
                'm.productId AS product_id',
                'm.movementType AS movement_type',
                'm.quantity AS quantity',
                'm.referenceType AS reference_type',
                'm.referenceId AS reference_id',
                'm.quantityBefore AS quantity_before',
                'm.quantityAfter AS quantity_after',
                'm.reservedBefore AS reserved_before',
                'm.reservedAfter AS reserved_after',
                'm.createdAt AS created_at'
            )
            ->from(StockMovement::class, 'm')
            ->orderBy('m.createdAt', 'DESC')
            ->addOrderBy('m.id', 'DESC')
            ->setMaxResults(500);
        $filterFields = [
            'warehouse_id' => 'warehouseId',
            'product_id' => 'productId',
            'movement_type' => 'movementType',
            'reference_id' => 'referenceId',
        ];
        foreach ($filterFields as $input => $field) {
            if (!empty($filters[$input])) {
                $parameter = 'filter_' . $input;
                $query->andWhere("m.{$field} = :{$parameter}")->setParameter($parameter, $filters[$input]);
            }
        }
        $rows = $query->getQuery()->getArrayResult();
        foreach ($rows as &$row) {
            $row['created_at'] = $this->dateValue($row['created_at']);
        }
        return $rows;
    }

    public function listRestockOrders(array $filters): array
    {
        $query = $this->db->createQueryBuilder()
            ->select('o')
            ->from(RestockOrder::class, 'o')
            ->orderBy('o.createdAt', 'DESC')
            ->setMaxResults(500);
        if (!empty($filters['status'])) {
            $query->andWhere('o.status = :status')->setParameter('status', $filters['status']);
        }
        if (!empty($filters['warehouse_id'])) {
            $query->andWhere('o.warehouseId = :warehouseId')
                ->setParameter('warehouseId', $filters['warehouse_id']);
        }
        $orders = $query->getQuery()->getResult();
        $result = [];
        foreach ($orders as $order) {
            $result[] = $this->restockOrderArray($order);
        }
        return $result;
    }

    public function rejectRestockOrder(string $id, array $input): array
    {
        $reason = $this->optionalString($input, 'reason');
        $result = [];
        $this->transaction(function () use ($id, $reason, &$result): void {
            $order = $this->db->find(RestockOrder::class, $id);
            if (!$order instanceof RestockOrder) {
                throw new ApiException(404, 'Restock order not found');
            }
            if (!in_array($order->status, ['WAITING_SUPPLIER', 'RESERVED'], true)) {
                throw new ApiException(409, 'Only waiting or reserved orders can be rejected');
            }
            if ($order->status === 'RESERVED') {
                foreach ($this->restockItems($id) as $item) {
                    $stock = $this->stock($order->warehouseId, $item->productId);
                    $reserved = $stock->reserved - $item->quantity;
                    if ($reserved < 0) {
                        throw new ApiException(409, 'Reserved stock is inconsistent for this order');
                    }
                    $this->movement(
                        $order->warehouseId,
                        $item->productId,
                        'RELEASE',
                        $item->quantity,
                        'RESTOCK_ORDER',
                        $id,
                        $stock->quantity,
                        $stock->quantity,
                        $stock->reserved,
                        $reserved
                    );
                    $stock->reserved = $reserved;
                    $stock->updatedAt = new DateTimeImmutable();
                }
            }
            $order->status = 'REJECTED';
            $order->rejectionReason = $reason;
            $order->updatedAt = new DateTimeImmutable();
            $result = $this->restockOrderArray($order);
        });
        return $result;
    }

    public function createPurchaseRequest(array $input): array
    {
        $supplierId = $this->requiredString($input, 'supplier_id');
        $items = $this->inputItems($input);
        $defaultWarehouseId = isset($input['warehouse_id']) ? $this->requiredString($input, 'warehouse_id') : null;
        $purchaseItems = [];
        foreach ($items as $item) {
            $warehouseId = $item['warehouse_id'] ?? $defaultWarehouseId;
            if (!is_string($warehouseId) || $warehouseId === '') {
                throw new ApiException(422, 'Provide warehouse_id for the request or each item');
            }
            $purchaseItems[] = [
                'warehouse_id' => $warehouseId,
                'product_id' => $item['product_id'],
                'quantity' => $item['quantity'],
            ];
        }
        $id = $this->uuid();
        $this->transaction(function () use ($id, $supplierId, $purchaseItems): void {
            $this->assertActiveWarehouses(array_column($purchaseItems, 'warehouse_id'));
            $request = new PurchaseRequest($id, $supplierId, 'REQUESTED');
            $this->db->persist($request);
            foreach ($purchaseItems as $item) {
                $this->db->persist(new PurchaseRequestItem(
                    $id,
                    $item['warehouse_id'],
                    $item['product_id'],
                    $item['quantity']
                ));
            }
            $this->addOutbox('po.requested', [
                'purchase_request_id' => $id,
                'supplier_id' => $supplierId,
                'items' => $purchaseItems,
            ]);
        });
        return $this->purchaseRequestArray($this->requiredPurchaseRequest($id));
    }

    public function listPurchaseRequests(array $filters): array
    {
        $query = $this->db->createQueryBuilder()
            ->select('p')
            ->from(PurchaseRequest::class, 'p')
            ->orderBy('p.createdAt', 'DESC')
            ->setMaxResults(500);
        if (!empty($filters['status'])) {
            $query->andWhere('p.status = :status')->setParameter('status', $filters['status']);
        }
        if (!empty($filters['supplier_id'])) {
            $query->andWhere('p.supplierId = :supplierId')->setParameter('supplierId', $filters['supplier_id']);
        }
        $result = [];
        foreach ($query->getQuery()->getResult() as $request) {
            $result[] = $this->purchaseRequestArray($request);
        }
        return $result;
    }

    public function receiveGoods(array $input): array
    {
        $poId = $this->requiredString($input, 'po_id');
        $items = $this->inputItems($input);
        $receiptId = $this->uuid();
        $result = [];
        $this->transaction(function () use ($poId, $items, $receiptId, &$result): void {
            $purchase = $this->purchaseByPoOrId($poId);
            if (!in_array($purchase->status, ['DELIVERED', 'PARTIALLY_RECEIVED'], true)) {
                throw new ApiException(409, 'Goods can only be received after the PO is delivered');
            }
            $this->db->persist(new GoodsReceipt($receiptId, $purchase->id));
            $receiptLines = [];
            $seen = [];
            foreach ($items as $item) {
                $lines = $this->db->getRepository(PurchaseRequestItem::class)->findBy([
                    'purchaseRequestId' => $purchase->id,
                    'productId' => $item['product_id'],
                ]);
                if (isset($item['warehouse_id'])) {
                    $lines = array_values(array_filter(
                        $lines,
                        static fn(PurchaseRequestItem $line): bool => $line->warehouseId === $item['warehouse_id']
                    ));
                }
                if (count($lines) !== 1) {
                    throw new ApiException(422, 'Receipt item must match exactly one PO line; include warehouse_id if needed');
                }
                $line = $lines[0];
                $key = $this->stockKey($line->warehouseId, $line->productId);
                if (isset($seen[$key])) {
                    throw new ApiException(422, 'Duplicate product/warehouse receipt items are not allowed');
                }
                $seen[$key] = true;
                if ($line->receivedQuantity + $item['quantity'] > $line->quantity) {
                    throw new ApiException(409, 'Receipt quantity exceeds the outstanding PO quantity');
                }
                $receiptLines[] = [$line, $item['quantity']];
            }

            foreach ($receiptLines as [$line, $quantity]) {
                $stock = $this->stock($line->warehouseId, $line->productId);
                $newQuantity = $stock->quantity + $quantity;
                $this->db->persist(new GoodsReceiptItem(
                    $receiptId,
                    $line->warehouseId,
                    $line->productId,
                    $quantity
                ));
                $this->movement(
                    $line->warehouseId,
                    $line->productId,
                    'IN',
                    $quantity,
                    'GOODS_RECEIPT',
                    $receiptId,
                    $stock->quantity,
                    $newQuantity,
                    $stock->reserved,
                    $stock->reserved
                );
                $stock->quantity = $newQuantity;
                $stock->updatedAt = new DateTimeImmutable();
                $line->receivedQuantity += $quantity;
            }
            $purchaseItems = $this->db->getRepository(PurchaseRequestItem::class)->findBy([
                'purchaseRequestId' => $purchase->id,
            ]);
            $hasOutstandingItems = array_filter(
                $purchaseItems,
                static fn(PurchaseRequestItem $item): bool => $item->receivedQuantity < $item->quantity
            ) !== [];
            $purchase->status = $hasOutstandingItems ? 'PARTIALLY_RECEIVED' : 'RECEIVED';
            $purchase->updatedAt = new DateTimeImmutable();
            $this->processWaitingOrders();
            $result = $this->goodsReceiptArray($receiptId);
        });
        return $result;
    }

    private function processWaitingOrders(): void
    {
        $orders = $this->db->getRepository(RestockOrder::class)->findBy(
            ['status' => 'WAITING_SUPPLIER'],
            ['createdAt' => 'ASC', 'id' => 'ASC']
        );
        foreach ($orders as $order) {
            $items = $this->restockItems($order->id);
            $stocks = [];
            $available = true;
            foreach ($items as $item) {
                $stock = $this->stock($order->warehouseId, $item->productId);
                $stocks[] = [$item, $stock];
                if ($stock->quantity - $stock->reserved < $item->quantity) {
                    $available = false;
                }
            }
            if (!$available) {
                continue;
            }
            $eventItems = [];
            foreach ($stocks as [$item, $stock]) {
                $reserved = $stock->reserved + $item->quantity;
                $this->movement(
                    $order->warehouseId,
                    $item->productId,
                    'RESERVE',
                    $item->quantity,
                    'RESTOCK_ORDER',
                    $order->id,
                    $stock->quantity,
                    $stock->quantity,
                    $stock->reserved,
                    $reserved
                );
                $stock->reserved = $reserved;
                $stock->updatedAt = new DateTimeImmutable();
                $eventItems[] = ['product_id' => $item->productId, 'quantity' => $item->quantity];
            }
            $order->status = 'RESERVED';
            $order->updatedAt = new DateTimeImmutable();
            $this->addOutbox('shipment.requested', [
                'restock_order_id' => $order->id,
                'warehouse_id' => $order->warehouseId,
                'retail_id' => $order->retailId,
                'items' => $eventItems,
            ]);
        }
    }

    private function stock(string $warehouseId, string $productId): WarehouseStock
    {
        $stock = $this->db->find(WarehouseStock::class, [
            'warehouseId' => $warehouseId,
            'productId' => $productId,
        ]);
        if (!$stock instanceof WarehouseStock) {
            $stock = new WarehouseStock($warehouseId, $productId);
            $this->db->persist($stock);
        }
        return $stock;
    }

    private function movement(
        string $warehouseId,
        string $productId,
        string $type,
        int $quantity,
        string $referenceType,
        string $referenceId,
        int $quantityBefore,
        int $quantityAfter,
        int $reservedBefore,
        int $reservedAfter
    ): void {
        $this->db->persist(new StockMovement(
            $this->uuid(),
            $warehouseId,
            $productId,
            $type,
            $quantity,
            $referenceType,
            $referenceId,
            $quantityBefore,
            $quantityAfter,
            $reservedBefore,
            $reservedAfter
        ));
    }

    private function addOutbox(string $eventType, array $payload): void
    {
        $this->db->persist(new OutboxEvent($this->uuid(), $eventType, $payload));
    }

    private function assertActiveWarehouse(string $id): void
    {
        $warehouse = $this->db->find(WarehouseEntity::class, $id);
        if (!$warehouse instanceof WarehouseEntity) {
            throw new ApiException(404, 'Warehouse not found');
        }
        if (!$warehouse->isActive) {
            throw new ApiException(409, 'Warehouse is inactive');
        }
    }

    private function assertActiveWarehouses(array $ids): void
    {
        foreach (array_unique($ids) as $id) {
            $this->assertActiveWarehouse($id);
        }
    }

    private function restockItems(string $id): array
    {
        return $this->db->getRepository(RestockOrderItem::class)->findBy(
            ['restockOrderId' => $id],
            ['productId' => 'ASC']
        );
    }

    private function restockOrderArray(RestockOrder $order): array
    {
        $items = array_map(
            static fn(RestockOrderItem $item): array => [
                'restock_order_id' => $item->restockOrderId,
                'product_id' => $item->productId,
                'quantity' => $item->quantity,
            ],
            $this->restockItems($order->id)
        );
        return [
            'id' => $order->id,
            'warehouse_id' => $order->warehouseId,
            'retail_id' => $order->retailId,
            'status' => $order->status,
            'rejection_reason' => $order->rejectionReason,
            'created_at' => $this->date($order->createdAt),
            'updated_at' => $this->date($order->updatedAt),
            'items' => $items,
        ];
    }

    private function requiredPurchaseRequest(string $id): PurchaseRequest
    {
        $request = $this->db->find(PurchaseRequest::class, $id);
        if (!$request instanceof PurchaseRequest) {
            throw new ApiException(404, 'Purchase request not found');
        }
        return $request;
    }

    private function purchaseByPoOrId(string $poId): PurchaseRequest
    {
        $request = $this->db->createQueryBuilder()
            ->select('p')
            ->from(PurchaseRequest::class, 'p')
            ->where('p.poId = :poId OR p.id = :requestId')
            ->setParameter('poId', $poId)
            ->setParameter('requestId', $poId)
            ->orderBy('p.createdAt', 'DESC')
            ->addOrderBy('p.id', 'DESC')
            ->setMaxResults(1)
            ->getQuery()
            ->getOneOrNullResult();
        if (!$request instanceof PurchaseRequest) {
            throw new ApiException(404, 'Purchase order not found');
        }
        return $request;
    }

    private function purchaseRequestArray(PurchaseRequest $request): array
    {
        $items = $this->db->getRepository(PurchaseRequestItem::class)->findBy(
            ['purchaseRequestId' => $request->id],
            ['warehouseId' => 'ASC', 'productId' => 'ASC']
        );
        return [
            'id' => $request->id,
            'po_id' => $request->poId,
            'supplier_id' => $request->supplierId,
            'status' => $request->status,
            'created_at' => $this->date($request->createdAt),
            'updated_at' => $this->date($request->updatedAt),
            'items' => array_map(
                static fn(PurchaseRequestItem $item): array => [
                    'purchase_request_id' => $item->purchaseRequestId,
                    'warehouse_id' => $item->warehouseId,
                    'product_id' => $item->productId,
                    'quantity' => $item->quantity,
                    'received_quantity' => $item->receivedQuantity,
                ],
                $items
            ),
        ];
    }

    private function goodsReceiptArray(string $id): array
    {
        $receipt = $this->db->find(GoodsReceipt::class, $id);
        if (!$receipt instanceof GoodsReceipt) {
            throw new ApiException(404, 'Goods receipt not found');
        }
        $items = $this->db->getRepository(GoodsReceiptItem::class)->findBy(
            ['goodsReceiptId' => $id],
            ['id' => 'ASC']
        );
        return [
            'id' => $receipt->id,
            'purchase_request_id' => $receipt->purchaseRequestId,
            'created_at' => $this->date($receipt->createdAt),
            'items' => array_map(
                static fn(GoodsReceiptItem $item): array => [
                    'id' => $item->id,
                    'goods_receipt_id' => $item->goodsReceiptId,
                    'warehouse_id' => $item->warehouseId,
                    'product_id' => $item->productId,
                    'quantity' => $item->quantity,
                ],
                $items
            ),
        ];
    }

    private function warehouseArray(WarehouseEntity $warehouse): array
    {
        return [
            'id' => $warehouse->id,
            'code' => $warehouse->code,
            'name' => $warehouse->name,
            'address' => $warehouse->address,
            'is_active' => (int) $warehouse->isActive,
            'created_at' => $this->date($warehouse->createdAt),
            'updated_at' => $this->date($warehouse->updatedAt),
        ];
    }

    private function stockArray(WarehouseStock $stock): array
    {
        return [
            'warehouse_id' => $stock->warehouseId,
            'product_id' => $stock->productId,
            'quantity' => $stock->quantity,
            'reserved' => $stock->reserved,
            'min_stock' => $stock->minStock,
            'updated_at' => $this->date($stock->updatedAt),
            'available' => $stock->quantity - $stock->reserved,
        ];
    }

    private function inputItems(array $input): array
    {
        if (!isset($input['items']) || !is_array($input['items']) || $input['items'] === []) {
            throw new ApiException(422, 'items must be a non-empty array');
        }
        $items = [];
        $keys = [];
        foreach ($input['items'] as $item) {
            if (!is_array($item) || array_is_list($item)) {
                throw new ApiException(422, 'Each item must be an object');
            }
            $productId = $this->requiredString($item, 'product_id');
            $quantity = $this->integer($item, 'quantity');
            if ($quantity <= 0) {
                throw new ApiException(422, 'Item quantity must be greater than zero');
            }
            $warehouseId = isset($item['warehouse_id']) ? $this->requiredString($item, 'warehouse_id') : null;
            $key = ($warehouseId ?? '') . "\0" . $productId;
            if (isset($keys[$key])) {
                throw new ApiException(422, 'Duplicate product/warehouse items are not allowed');
            }
            $keys[$key] = true;
            $items[] = ['product_id' => $productId, 'quantity' => $quantity, 'warehouse_id' => $warehouseId];
        }
        return $items;
    }

    private function requiredString(array $input, string $key): string
    {
        $value = $input[$key] ?? null;
        if (!is_string($value) || trim($value) === '') {
            throw new ApiException(422, "{$key} is required and must be a non-empty string");
        }
        return trim($value);
    }

    private function optionalString(array $input, string $key): ?string
    {
        if (!array_key_exists($key, $input) || $input[$key] === null) {
            return null;
        }
        if (!is_string($input[$key])) {
            throw new ApiException(422, "{$key} must be a string or null");
        }
        return trim($input[$key]);
    }

    private function integer(array $input, string $key): int
    {
        $value = $input[$key] ?? null;
        if (!is_int($value)) {
            throw new ApiException(422, "{$key} must be an integer");
        }
        return $value;
    }

    private function transaction(callable $callback): mixed
    {
        $connection = $this->db->getConnection();
        $connection->beginTransaction();
        try {
            $result = $callback();
            $this->db->flush();
            $connection->commit();
            return $result;
        } catch (Throwable $exception) {
            if ($connection->isTransactionActive()) {
                $connection->rollBack();
            }
            $this->db->clear();
            throw $exception;
        }
    }

    private function date(DateTimeImmutable $date): string
    {
        return $date->format('Y-m-d H:i:s');
    }

    private function dateValue(mixed $value): ?string
    {
        if ($value instanceof \DateTimeInterface) {
            return $value->format('Y-m-d H:i:s');
        }
        return is_string($value) ? $value : null;
    }

    private function stockKey(string $warehouseId, string $productId): string
    {
        return $warehouseId . "\0" . $productId;
    }

    private function uuid(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr(ord($bytes[6]) & 0x0f | 0x40);
        $bytes[8] = chr(ord($bytes[8]) & 0x3f | 0x80);
        $hex = bin2hex($bytes);
        return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-' . substr($hex, 12, 4) . '-'
            . substr($hex, 16, 4) . '-' . substr($hex, 20);
    }
}
