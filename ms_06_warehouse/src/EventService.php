<?php
declare(strict_types=1);

namespace Warehouse;

use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\ORM\EntityManagerInterface;
use Throwable;
use Warehouse\Entity\OutboxEvent;
use Warehouse\Entity\ProcessedEvent;
use Warehouse\Entity\PurchaseRequest;
use Warehouse\Entity\RestockOrder;
use Warehouse\Entity\RestockOrderItem;
use Warehouse\Entity\StockMovement;
use Warehouse\Entity\Warehouse as WarehouseEntity;
use Warehouse\Entity\WarehouseStock;

final class EventService
{
    public function __construct(private readonly EntityManagerInterface $db)
    {
    }

    public function consume(array $event): array
    {
        $eventId = $event['event_id'] ?? null;
        $eventType = $event['event_type'] ?? null;
        $payload = $event['payload'] ?? null;
        if (!is_string($eventId) || trim($eventId) === '' || !is_string($eventType) || !is_array($payload)) {
            throw new ApiException(422, 'event_id, event_type and object payload are required');
        }
        $allowed = [
            'restock.requested',
            'shipment.shipped',
            'po.confirmed',
            'po.shipped',
            'po.delivered',
            'po.cancelled',
        ];
        if (!in_array($eventType, $allowed, true)) {
            throw new ApiException(422, 'Unsupported event_type');
        }

        $eventId = trim($eventId);
        $connection = $this->db->getConnection();
        $connection->beginTransaction();
        try {
            $processed = $this->db->find(ProcessedEvent::class, $eventId);
            if ($processed instanceof ProcessedEvent) {
                $connection->rollBack();
                return ['duplicate' => true, 'event_id' => $eventId];
            }
            $this->db->persist(new ProcessedEvent($eventId, $eventType));

            match ($eventType) {
                'restock.requested' => $this->restockRequested($payload),
                'shipment.shipped' => $this->shipmentShipped($payload),
                'po.confirmed' => $this->purchaseOrderStatus($payload, 'CONFIRMED'),
                'po.shipped' => $this->purchaseOrderStatus($payload, 'SHIPPED'),
                'po.delivered' => $this->purchaseOrderStatus($payload, 'DELIVERED'),
                'po.cancelled' => $this->purchaseOrderStatus($payload, 'CANCELLED'),
            };
            $this->db->flush();
            $connection->commit();
            return ['duplicate' => false, 'event_id' => $eventId];
        } catch (Throwable $exception) {
            if ($connection->isTransactionActive()) {
                $connection->rollBack();
            }
            $this->db->clear();
            if ($exception instanceof UniqueConstraintViolationException) {
                if ($this->db->find(ProcessedEvent::class, $eventId) instanceof ProcessedEvent) {
                    return ['duplicate' => true, 'event_id' => $eventId];
                }
                throw new ApiException(409, 'Restock order already exists with a different event id');
            }
            throw $exception;
        }
    }

    private function restockRequested(array $payload): void
    {
        $orderId = $this->string($payload, 'restock_order_id', 'order_id');
        $warehouseId = $this->string($payload, 'warehouse_id');
        $retailId = $this->string($payload, 'retail_id');
        $items = $this->items($payload);
        $this->activeWarehouse($warehouseId);

        $order = new RestockOrder($orderId, $warehouseId, $retailId, 'WAITING_SUPPLIER');
        $this->db->persist($order);
        foreach ($items as $item) {
            $this->db->persist(new RestockOrderItem($orderId, $item['product_id'], $item['quantity']));
        }

        $stocks = [];
        $shortages = [];
        foreach ($items as $item) {
            $stock = $this->stock($warehouseId, $item['product_id']);
            $stocks[] = [$item, $stock];
            $available = $stock->quantity - $stock->reserved;
            if ($available < $item['quantity']) {
                $shortages[] = [
                    'product_id' => $item['product_id'],
                    'requested' => $item['quantity'],
                    'available' => $available,
                    'shortage' => $item['quantity'] - $available,
                ];
            }
        }

        if ($shortages !== []) {
            $this->addOutbox('warehouse.stock.insufficient', [
                'restock_order_id' => $orderId,
                'warehouse_id' => $warehouseId,
                'retail_id' => $retailId,
                'shortages' => $shortages,
            ]);
            return;
        }

        foreach ($stocks as [$item, $stock]) {
            $reserved = $stock->reserved + $item['quantity'];
            $this->movement(
                $warehouseId,
                $item['product_id'],
                'RESERVE',
                $item['quantity'],
                $orderId,
                $stock->quantity,
                $stock->quantity,
                $stock->reserved,
                $reserved
            );
            $stock->reserved = $reserved;
        }
        $order->status = 'RESERVED';
        $this->addOutbox('shipment.requested', [
            'restock_order_id' => $orderId,
            'warehouse_id' => $warehouseId,
            'retail_id' => $retailId,
            'items' => array_map(
                static fn(array $item): array => [
                    'product_id' => $item['product_id'],
                    'quantity' => $item['quantity'],
                ],
                $items
            ),
        ]);
    }

    private function shipmentShipped(array $payload): void
    {
        $orderId = $this->string($payload, 'restock_order_id', 'order_id');
        $order = $this->db->find(RestockOrder::class, $orderId);
        if (!$order instanceof RestockOrder) {
            throw new ApiException(404, 'Restock order not found');
        }
        if ($order->status !== 'RESERVED') {
            throw new ApiException(409, 'Restock order is not reserved for shipment');
        }

        $updates = [];
        $items = $this->db->getRepository(RestockOrderItem::class)->findBy(
            ['restockOrderId' => $orderId],
            ['productId' => 'ASC']
        );
        foreach ($items as $item) {
            $stock = $this->stock($order->warehouseId, $item->productId);
            $reserved = $stock->reserved - $item->quantity;
            $quantity = $stock->quantity - $item->quantity;
            if ($reserved < 0 || $quantity < 0 || $reserved > $quantity) {
                throw new ApiException(409, 'Reserved stock is inconsistent for this shipment');
            }
            $updates[] = [$item, $stock, $quantity, $reserved];
        }
        foreach ($updates as [$item, $stock, $quantity, $reserved]) {
            $this->movement(
                $order->warehouseId,
                $item->productId,
                'OUT',
                $stock->quantity - $quantity,
                $orderId,
                $stock->quantity,
                $quantity,
                $stock->reserved,
                $stock->reserved
            );
            $this->movement(
                $order->warehouseId,
                $item->productId,
                'RELEASE',
                $stock->reserved - $reserved,
                $orderId,
                $quantity,
                $quantity,
                $stock->reserved,
                $reserved
            );
            $stock->quantity = $quantity;
            $stock->reserved = $reserved;
        }
        $order->status = 'SHIPPED';
    }

    private function purchaseOrderStatus(array $payload, string $status): void
    {
        $poId = $this->string($payload, 'po_id', 'purchase_request_id');
        $requestId = isset($payload['purchase_request_id']) && is_string($payload['purchase_request_id'])
            ? $payload['purchase_request_id'] : $poId;
        $request = $this->db->createQueryBuilder()
            ->select('p')
            ->from(PurchaseRequest::class, 'p')
            ->where('p.poId = :poId OR p.id = :requestId')
            ->setParameter('poId', $poId)
            ->setParameter('requestId', $requestId)
            ->orderBy('p.createdAt', 'DESC')
            ->addOrderBy('p.id', 'DESC')
            ->setMaxResults(1)
            ->getQuery()
            ->getOneOrNullResult();
        if (!$request instanceof PurchaseRequest) {
            throw new ApiException(404, 'Purchase request not found for PO event');
        }
        $allowedTransitions = [
            'REQUESTED' => ['CONFIRMED', 'CANCELLED'],
            'CONFIRMED' => ['SHIPPED'],
            'SHIPPED' => ['DELIVERED'],
            'DELIVERED' => [],
            'PARTIALLY_RECEIVED' => [],
            'RECEIVED' => [],
            'CANCELLED' => [],
        ];
        if ($request->status !== $status) {
            if (!in_array($status, $allowedTransitions[$request->status] ?? [], true)) {
                throw new ApiException(409, "Invalid purchase order transition {$request->status} -> {$status}");
            }
            $request->poId ??= $poId;
            $request->status = $status;
            $request->updatedAt = new \DateTimeImmutable();
        }
    }

    private function activeWarehouse(string $id): void
    {
        $warehouse = $this->db->find(WarehouseEntity::class, $id);
        if (!$warehouse instanceof WarehouseEntity) {
            throw new ApiException(404, 'Warehouse not found');
        }
        if (!$warehouse->isActive) {
            throw new ApiException(409, 'Warehouse is inactive');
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
            'RESTOCK_ORDER',
            $referenceId,
            $quantityBefore,
            $quantityAfter,
            $reservedBefore,
            $reservedAfter
        ));
    }

    private function addOutbox(string $type, array $payload): void
    {
        $this->db->persist(new OutboxEvent($this->uuid(), $type, $payload));
    }

    private function items(array $payload): array
    {
        if (!isset($payload['items']) || !is_array($payload['items']) || $payload['items'] === []) {
            throw new ApiException(422, 'Event items must be a non-empty array');
        }
        $items = [];
        $seen = [];
        foreach ($payload['items'] as $item) {
            if (!is_array($item) || !isset($item['product_id'], $item['quantity'])
                || !is_string($item['product_id']) || !is_int($item['quantity']) || $item['quantity'] <= 0) {
                throw new ApiException(422, 'Each event item needs a product_id and positive integer quantity');
            }
            if (isset($seen[$item['product_id']])) {
                throw new ApiException(422, 'Duplicate product items are not allowed');
            }
            $seen[$item['product_id']] = true;
            $items[] = ['product_id' => $item['product_id'], 'quantity' => $item['quantity']];
        }
        usort($items, static fn(array $left, array $right): int => strcmp($left['product_id'], $right['product_id']));
        return $items;
    }

    private function string(array $data, string ...$keys): string
    {
        foreach ($keys as $key) {
            if (isset($data[$key])) {
                if (!is_string($data[$key]) || trim($data[$key]) === '') {
                    throw new ApiException(422, "{$key} must be a non-empty string");
                }
                return trim($data[$key]);
            }
        }
        throw new ApiException(422, implode(' or ', $keys) . ' is required');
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
