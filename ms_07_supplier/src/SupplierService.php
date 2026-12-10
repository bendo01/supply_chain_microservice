<?php
declare(strict_types=1);

namespace Supplier;

use DateTimeImmutable;
use Doctrine\DBAL\Exception\ForeignKeyConstraintViolationException;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\DBAL\LockMode;
use Doctrine\ORM\EntityManagerInterface;
use Supplier\Entity\OutboxEvent;
use Supplier\Entity\ProcessedEvent;
use Supplier\Entity\PurchaseOrder;
use Supplier\Entity\PurchaseOrderItem;
use Supplier\Entity\Supplier;
use Supplier\Entity\SupplierProduct;

final class SupplierService
{
    public function __construct(private EntityManagerInterface $entityManager)
    {
    }

    public function listSuppliers(): array
    {
        $suppliers = $this->entityManager->createQueryBuilder()
            ->select('supplier')
            ->from(Supplier::class, 'supplier')
            ->orderBy('supplier.name')
            ->addOrderBy('supplier.code')
            ->getQuery()
            ->getResult();

        return array_map(fn(Supplier $supplier): array => $this->supplierData($supplier), $suppliers);
    }

    public function getSupplier(string $id): array
    {
        return $this->supplierData($this->findSupplier($id));
    }

    public function createSupplier(array $input): array
    {
        $this->rejectUnknownFields($input, ['code', 'name', 'contact', 'address', 'is_active']);
        $supplier = new Supplier(
            $this->uuid(),
            $this->requiredString($input, 'code', 64),
            $this->requiredString($input, 'name', 150),
            $this->nullableString($input, 'contact', 255),
            $this->nullableString($input, 'address', 65535),
            $this->boolean($input['is_active'] ?? true, 'is_active')
        );

        try {
            $this->entityManager->persist($supplier);
            $this->entityManager->flush();
        } catch (UniqueConstraintViolationException $exception) {
            throw new ApiException(409, 'Supplier code already exists', 0, $exception);
        }

        return $this->supplierData($supplier);
    }

    public function updateSupplier(string $id, array $input): array
    {
        $this->rejectUnknownFields($input, ['code', 'name', 'contact', 'address', 'is_active']);
        if ($input === []) {
            throw new ApiException(422, 'At least one supplier field is required');
        }

        $supplier = $this->findSupplier($id);
        if (array_key_exists('code', $input)) {
            $supplier->setCode($this->requiredString($input, 'code', 64));
        }
        if (array_key_exists('name', $input)) {
            $supplier->setName($this->requiredString($input, 'name', 150));
        }
        if (array_key_exists('contact', $input)) {
            $supplier->setContact($this->nullableString($input, 'contact', 255));
        }
        if (array_key_exists('address', $input)) {
            $supplier->setAddress($this->nullableString($input, 'address', 65535));
        }
        if (array_key_exists('is_active', $input)) {
            $supplier->setActive($this->boolean($input['is_active'], 'is_active'));
        }

        try {
            $this->entityManager->flush();
        } catch (UniqueConstraintViolationException $exception) {
            throw new ApiException(409, 'Supplier code already exists', 0, $exception);
        }

        return $this->supplierData($supplier);
    }

    public function deleteSupplier(string $id): void
    {
        $supplier = $this->entityManager->find(Supplier::class, $id);
        if (!$supplier instanceof Supplier) {
            throw new ApiException(404, 'Supplier not found');
        }

        $this->entityManager->remove($supplier);
        try {
            $this->entityManager->flush();
        } catch (ForeignKeyConstraintViolationException $exception) {
            throw new ApiException(409, 'Supplier has purchase orders and cannot be deleted', 0, $exception);
        }
    }

    public function listSupplierProducts(array $filters, string $role, ?string $supplierId): array
    {
        $commodityId = $filters['commodity_id'] ?? null;
        if ($commodityId !== null && (!is_string($commodityId) || trim($commodityId) === '')) {
            throw new ApiException(422, 'commodity_id must be a non-empty string');
        }
        if ($role === 'WAREHOUSE_MANAGER' && $commodityId === null) {
            throw new ApiException(422, 'commodity_id is required');
        }

        $query = $this->entityManager->createQueryBuilder()
            ->select(
                'product.id AS id',
                'IDENTITY(product.supplier) AS supplier_id',
                'supplier.code AS supplier_code',
                'supplier.name AS supplier_name',
                'product.commodityId AS commodity_id',
                'product.price AS price',
                'product.leadTimeDays AS lead_time_days',
                'product.createdAt AS created_at',
                'product.updatedAt AS updated_at'
            )
            ->from(SupplierProduct::class, 'product')
            ->join('product.supplier', 'supplier');

        if ($role === 'SUPPLIER_ADMIN') {
            $query->andWhere('product.supplier = :supplier')
                ->setParameter('supplier', $this->ownedSupplier($supplierId));
        } elseif (isset($filters['supplier_id'])) {
            if (!is_string($filters['supplier_id']) || trim($filters['supplier_id']) === '') {
                throw new ApiException(422, 'supplier_id must be a non-empty string');
            }
            $query->andWhere('product.supplier = :supplier')
                ->setParameter('supplier', $this->supplierByReference(trim($filters['supplier_id'])));
        }

        if ($role === 'WAREHOUSE_MANAGER') {
            $query->andWhere('supplier.active = true');
        }
        if ($commodityId !== null) {
            $query->andWhere('product.commodityId = :commodityId')
                ->setParameter('commodityId', trim($commodityId));
        }

        $rows = $query->orderBy('product.commodityId')
            ->addOrderBy('product.price')
            ->addOrderBy('supplier.name')
            ->getQuery()
            ->getArrayResult();

        return array_map(fn(array $row): array => $this->dateFields($row, ['created_at', 'updated_at']), $rows);
    }

    public function createSupplierProduct(array $input, string $role, ?string $supplierId): array
    {
        $this->rejectUnknownFields($input, ['supplier_id', 'commodity_id', 'price', 'lead_time_days']);
        $supplierRef = $input['supplier_id'] ?? $supplierId;
        if (!is_string($supplierRef) || trim($supplierRef) === '') {
            throw new ApiException(422, 'supplier_id is required');
        }
        $supplier = $this->supplierByReference(trim($supplierRef), true);
        $this->assertSupplierOwnership($role, $supplierId, $supplier->getId());
        $product = new SupplierProduct(
            $this->uuid(),
            $supplier,
            $this->requiredString($input, 'commodity_id', 128),
            $this->price($input['price'] ?? null),
            $this->nonNegativeInteger($input['lead_time_days'] ?? null, 'lead_time_days')
        );

        try {
            $this->entityManager->persist($product);
            $this->entityManager->flush();
        } catch (UniqueConstraintViolationException $exception) {
            throw new ApiException(409, 'This commodity already exists in the supplier catalog', 0, $exception);
        }

        return $this->supplierProductData($product);
    }

    public function getSupplierProduct(string $id, string $role, ?string $supplierId): array
    {
        $product = $this->entityManager->find(SupplierProduct::class, $id);
        if (!$product instanceof SupplierProduct) {
            throw new ApiException(404, 'Supplier product not found');
        }
        $this->assertSupplierOwnership($role, $supplierId, $product->getSupplier()->getId());
        return $this->supplierProductData($product);
    }

    public function updateSupplierProduct(string $id, array $input, string $role, ?string $supplierId): array
    {
        $this->rejectUnknownFields($input, ['commodity_id', 'price', 'lead_time_days']);
        if ($input === []) {
            throw new ApiException(422, 'At least one supplier product field is required');
        }

        $product = $this->entityManager->find(SupplierProduct::class, $id);
        if (!$product instanceof SupplierProduct) {
            throw new ApiException(404, 'Supplier product not found');
        }
        $this->assertSupplierOwnership($role, $supplierId, $product->getSupplier()->getId());

        if (array_key_exists('commodity_id', $input)) {
            $product->setCommodityId($this->requiredString($input, 'commodity_id', 128));
        }
        if (array_key_exists('price', $input)) {
            $product->setPrice($this->price($input['price']));
        }
        if (array_key_exists('lead_time_days', $input)) {
            $product->setLeadTimeDays($this->nonNegativeInteger($input['lead_time_days'], 'lead_time_days'));
        }

        try {
            $this->entityManager->flush();
        } catch (UniqueConstraintViolationException $exception) {
            throw new ApiException(409, 'This commodity already exists in the supplier catalog', 0, $exception);
        }

        return $this->supplierProductData($product);
    }

    public function deleteSupplierProduct(string $id, string $role, ?string $supplierId): void
    {
        $product = $this->entityManager->find(SupplierProduct::class, $id);
        if (!$product instanceof SupplierProduct) {
            throw new ApiException(404, 'Supplier product not found');
        }
        $this->assertSupplierOwnership($role, $supplierId, $product->getSupplier()->getId());
        $this->entityManager->remove($product);
        $this->entityManager->flush();
    }

    public function listPurchaseOrders(array $filters, string $role, ?string $supplierId): array
    {
        $query = $this->entityManager->createQueryBuilder()
            ->select(
                'purchaseOrder.id AS id',
                'purchaseOrder.poNumber AS po_number',
                'IDENTITY(purchaseOrder.supplier) AS supplier_id',
                'purchaseOrder.warehouseId AS warehouse_id',
                'purchaseOrder.purchaseRequestId AS purchase_request_id',
                'purchaseOrder.status AS status',
                'purchaseOrder.total AS total',
                'purchaseOrder.createdAt AS created_at',
                'purchaseOrder.updatedAt AS updated_at'
            )
            ->from(PurchaseOrder::class, 'purchaseOrder');

        if ($role === 'SUPPLIER_ADMIN') {
            $query->andWhere('purchaseOrder.supplier = :supplier')
                ->setParameter('supplier', $this->ownedSupplier($supplierId));
        } elseif (isset($filters['supplier_id'])) {
            if (!is_string($filters['supplier_id']) || trim($filters['supplier_id']) === '') {
                throw new ApiException(422, 'supplier_id must be a non-empty string');
            }
            $query->andWhere('purchaseOrder.supplier = :supplier')
                ->setParameter('supplier', $this->supplierByReference(trim($filters['supplier_id'])));
        }
        if (isset($filters['status'])) {
            $status = strtoupper((string) $filters['status']);
            if (!in_array($status, ['CREATED', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED'], true)) {
                throw new ApiException(422, 'Invalid purchase order status filter');
            }
            $query->andWhere('purchaseOrder.status = :status')->setParameter('status', $status);
        }
        if (isset($filters['purchase_request_id'])) {
            if (!is_string($filters['purchase_request_id']) || trim($filters['purchase_request_id']) === '') {
                throw new ApiException(422, 'purchase_request_id must be a non-empty string');
            }
            $query->andWhere('purchaseOrder.purchaseRequestId = :requestId')
                ->setParameter('requestId', trim($filters['purchase_request_id']));
        }

        $rows = $query->orderBy('purchaseOrder.createdAt', 'DESC')
            ->addOrderBy('purchaseOrder.id', 'DESC')
            ->setMaxResults(100)
            ->getQuery()
            ->getArrayResult();

        return array_map(fn(array $row): array => $this->dateFields($row, ['created_at', 'updated_at']), $rows);
    }

    public function getPurchaseOrder(string $id, string $role, ?string $supplierId): array
    {
        $order = $this->findPurchaseOrder($id);
        if ($role === 'SUPPLIER_ADMIN') {
            $this->assertSupplierOwnership($role, $supplierId, $order->getSupplier()->getId());
        }
        return $this->purchaseOrderData($order);
    }

    public function transitionPurchaseOrder(
        string $id,
        string $nextStatus,
        string $role,
        ?string $supplierId
    ): array {
        $transitions = [
            'CONFIRMED' => ['CREATED'],
            'SHIPPED' => ['CONFIRMED'],
            'DELIVERED' => ['SHIPPED'],
            'CANCELLED' => ['CREATED'],
        ];

        $this->transaction(function () use ($id, $nextStatus, $role, $supplierId, $transitions): void {
            $order = $this->entityManager->find(PurchaseOrder::class, $id, LockMode::PESSIMISTIC_WRITE);
            if (!$order instanceof PurchaseOrder) {
                throw new ApiException(404, 'Purchase order not found');
            }
            if ($role === 'SUPPLIER_ADMIN') {
                $this->assertSupplierOwnership($role, $supplierId, $order->getSupplier()->getId());
            }
            if (!in_array($order->getStatus(), $transitions[$nextStatus] ?? [], true)) {
                throw new ApiException(
                    409,
                    "Invalid purchase order transition {$order->getStatus()} -> {$nextStatus}"
                );
            }

            $order->setStatus($nextStatus);
            $this->entityManager->persist(new OutboxEvent(
                $this->uuid(),
                'po.' . strtolower($nextStatus),
                $this->eventPayload($order)
            ));
        });

        return $this->getPurchaseOrder($id, $role, $supplierId);
    }

    public function consume(array $event): array
    {
        $eventId = $event['event_id'] ?? null;
        $eventType = $event['event_type'] ?? null;
        $payload = $event['payload'] ?? null;
        if (!is_string($eventId) || trim($eventId) === '' || strlen($eventId) > 128
            || $eventType !== 'po.requested' || !is_array($payload) || array_is_list($payload)) {
            throw new ApiException(422, 'A valid po.requested event_id and object payload are required');
        }
        $eventId = trim($eventId);

        if ($this->entityManager->find(ProcessedEvent::class, $eventId) instanceof ProcessedEvent) {
            return ['duplicate' => true, 'event_id' => $eventId];
        }

        try {
            $orderId = $this->transaction(function () use ($eventId, $eventType, $payload): string {
                if ($this->entityManager->find(ProcessedEvent::class, $eventId) instanceof ProcessedEvent) {
                    return '';
                }

                $this->entityManager->persist(new ProcessedEvent($eventId, $eventType));
                $this->entityManager->flush();
                return $this->createPurchaseOrderFromRequest($payload)->getId();
            });
        } catch (UniqueConstraintViolationException $exception) {
            $this->entityManager = Database::entityManager();
            if ($this->entityManager->find(ProcessedEvent::class, $eventId) instanceof ProcessedEvent) {
                return ['duplicate' => true, 'event_id' => $eventId];
            }
            throw new ApiException(409, 'Purchase request already has a purchase order', 0, $exception);
        }

        if ($orderId === '') {
            return ['duplicate' => true, 'event_id' => $eventId];
        }
        $purchaseOrder = $this->purchaseOrderData($this->findPurchaseOrder($orderId));
        unset($purchaseOrder['items']);
        return [
            'duplicate' => false,
            'event_id' => $eventId,
            'purchase_order' => $purchaseOrder,
        ];
    }

    private function createPurchaseOrderFromRequest(array $payload): PurchaseOrder
    {
        $requestId = $this->requiredString($payload, 'purchase_request_id', 128);
        $supplier = $this->supplierByReference($this->requiredString($payload, 'supplier_id', 64), true);
        if (!isset($payload['items']) || !is_array($payload['items']) || !array_is_list($payload['items'])
            || $payload['items'] === []) {
            throw new ApiException(422, 'Event items must be a non-empty array');
        }
        $defaultWarehouse = $payload['warehouse_id'] ?? null;
        if ($defaultWarehouse !== null) {
            $defaultWarehouse = $this->warehouseId($defaultWarehouse);
        }

        $items = [];
        $seen = [];
        foreach ($payload['items'] as $item) {
            if (!is_array($item) || array_is_list($item)) {
                throw new ApiException(422, 'Each event item must be an object');
            }
            $commodityId = $item['commodity_id'] ?? $item['product_id'] ?? null;
            if (!is_string($commodityId) || trim($commodityId) === '' || strlen(trim($commodityId)) > 128) {
                throw new ApiException(422, 'Each event item needs a commodity_id or product_id');
            }
            $quantity = $item['quantity'] ?? null;
            if (!is_int($quantity) || $quantity < 1 || $quantity > 2147483647) {
                throw new ApiException(422, 'Each event item needs a positive integer quantity');
            }
            $warehouseId = $item['warehouse_id'] ?? $defaultWarehouse;
            if ($warehouseId !== null) {
                $warehouseId = $this->warehouseId($warehouseId);
            }
            $commodityId = trim($commodityId);
            $key = $commodityId . "\0" . ($warehouseId ?? '');
            if (isset($seen[$key])) {
                throw new ApiException(422, 'Duplicate commodity and warehouse items are not allowed');
            }
            $seen[$key] = true;
            $items[] = [
                'commodity_id' => $commodityId,
                'warehouse_id' => $warehouseId,
                'quantity' => $quantity,
            ];
        }
        usort(
            $items,
            static fn(array $left, array $right): int =>
                [$left['commodity_id'], $left['warehouse_id'] ?? '']
                <=> [$right['commodity_id'], $right['warehouse_id'] ?? '']
        );

        $warehouseIds = array_values(array_unique(array_map(
            static fn(array $item): string => $item['warehouse_id'] ?? '',
            $items
        )));
        $headerWarehouseId = count($warehouseIds) === 1 && $warehouseIds[0] !== ''
            ? $warehouseIds[0]
            : null;

        $commodityIds = array_values(array_unique(array_column($items, 'commodity_id')));
        $offers = $this->entityManager->createQueryBuilder()
            ->select('product.commodityId AS commodity_id', 'product.price AS price')
            ->from(SupplierProduct::class, 'product')
            ->where('product.supplier = :supplier')
            ->andWhere('product.commodityId IN (:commodityIds)')
            ->setParameter('supplier', $supplier)
            ->setParameter('commodityIds', $commodityIds)
            ->getQuery()
            ->getArrayResult();
        $prices = [];
        foreach ($offers as $offer) {
            $prices[$offer['commodity_id']] = $offer['price'];
        }

        $orderId = $this->uuid();
        $order = new PurchaseOrder(
            $orderId,
            'PO-' . gmdate('Ymd') . '-' . strtoupper(substr(str_replace('-', '', $orderId), 0, 8)),
            $supplier,
            $headerWarehouseId,
            $requestId,
            'CREATED'
        );
        foreach ($items as $item) {
            if (!isset($prices[$item['commodity_id']])) {
                throw new ApiException(422, 'Supplier has no catalog price for commodity ' . $item['commodity_id']);
            }
            $order->addItem(new PurchaseOrderItem(
                $this->uuid(),
                $order,
                $item['commodity_id'],
                $item['warehouse_id'],
                $item['quantity'],
                (string) $prices[$item['commodity_id']]
            ));
        }

        $this->entityManager->persist($order);
        $this->entityManager->flush();
        $total = (string) $this->entityManager->createQueryBuilder()
            ->select('COALESCE(SUM(item.quantity * item.unitPrice), 0)')
            ->from(PurchaseOrderItem::class, 'item')
            ->where('item.purchaseOrder = :order')
            ->setParameter('order', $order)
            ->getQuery()
            ->getSingleScalarResult();
        $totalDigits = preg_replace('/\D/', '', $total);
        $maximumTotal = '99999999999999';
        if ($totalDigits === null || strlen($totalDigits) > strlen($maximumTotal)
            || (strlen($totalDigits) === strlen($maximumTotal) && strcmp($totalDigits, $maximumTotal) > 0)) {
            throw new ApiException(422, 'Purchase order total exceeds the supported maximum');
        }
        $order->setTotal($total);
        $this->entityManager->flush();

        return $order;
    }

    private function supplierData(Supplier $supplier): array
    {
        return [
            'id' => $supplier->getId(),
            'code' => $supplier->getCode(),
            'name' => $supplier->getName(),
            'contact' => $supplier->getContact(),
            'address' => $supplier->getAddress(),
            'is_active' => $supplier->isActive() ? 1 : 0,
            'created_at' => $supplier->getCreatedAt()->format('Y-m-d H:i:s'),
            'updated_at' => $supplier->getUpdatedAt()->format('Y-m-d H:i:s'),
        ];
    }

    private function supplierProductData(SupplierProduct $product): array
    {
        $supplier = $product->getSupplier();
        return [
            'id' => $product->getId(),
            'supplier_id' => $supplier->getId(),
            'supplier_code' => $supplier->getCode(),
            'supplier_name' => $supplier->getName(),
            'commodity_id' => $product->getCommodityId(),
            'price' => $product->getPrice(),
            'lead_time_days' => $product->getLeadTimeDays(),
            'created_at' => $product->getCreatedAt()->format('Y-m-d H:i:s'),
            'updated_at' => $product->getUpdatedAt()->format('Y-m-d H:i:s'),
        ];
    }

    private function purchaseOrderData(PurchaseOrder $order): array
    {
        $data = [
            'id' => $order->getId(),
            'po_number' => $order->getPoNumber(),
            'supplier_id' => $order->getSupplier()->getId(),
            'warehouse_id' => $order->getWarehouseId(),
            'purchase_request_id' => $order->getPurchaseRequestId(),
            'status' => $order->getStatus(),
            'total' => $order->getTotal(),
            'created_at' => $order->getCreatedAt()->format('Y-m-d H:i:s'),
            'updated_at' => $order->getUpdatedAt()->format('Y-m-d H:i:s'),
        ];
        $data['items'] = [];
        foreach ($order->getItems() as $item) {
            $data['items'][] = [
                'id' => $item->getId(),
                'commodity_id' => $item->getCommodityId(),
                'warehouse_id' => $item->getWarehouseId(),
                'quantity' => $item->getQuantity(),
                'unit_price' => $item->getUnitPrice(),
            ];
        }
        usort(
            $data['items'],
            static fn(array $left, array $right): int =>
                [$left['commodity_id'], $left['id']] <=> [$right['commodity_id'], $right['id']]
        );
        return $data;
    }

    private function eventPayload(PurchaseOrder $order): array
    {
        $data = $this->purchaseOrderData($order);
        $items = $data['items'];
        $data['po_id'] = $data['id'];
        unset($data['id']);
        unset($data['total'], $data['created_at'], $data['updated_at'], $data['items']);
        $data['items'] = array_map(
            static function (array $item): array {
                unset($item['id']);
                return $item;
            },
            $items
        );
        return $data;
    }

    private function transaction(callable $operation): mixed
    {
        $connection = $this->entityManager->getConnection();
        $connection->beginTransaction();
        try {
            $result = $operation();
            $this->entityManager->flush();
            $connection->commit();
            return $result;
        } catch (\Throwable $exception) {
            if ($connection->isTransactionActive()) {
                $connection->rollBack();
            }
            if ($this->entityManager->isOpen()) {
                $this->entityManager->clear();
            }
            throw $exception;
        }
    }

    private function findSupplier(string $id): Supplier
    {
        $supplier = $this->entityManager->find(Supplier::class, $id);
        if (!$supplier instanceof Supplier) {
            throw new ApiException(404, 'Supplier not found');
        }
        return $supplier;
    }

    private function findPurchaseOrder(string $id): PurchaseOrder
    {
        $order = $this->entityManager->find(PurchaseOrder::class, $id);
        if (!$order instanceof PurchaseOrder) {
            throw new ApiException(404, 'Purchase order not found');
        }
        return $order;
    }

    private function supplierByReference(string $reference, bool $requireActive = false): Supplier
    {
        $supplier = $this->entityManager->find(Supplier::class, $reference);
        if (!$supplier instanceof Supplier) {
            $supplier = $this->entityManager->getRepository(Supplier::class)->findOneBy(['code' => $reference]);
        }
        if (!$supplier instanceof Supplier) {
            throw new ApiException(404, 'Supplier not found');
        }
        if ($requireActive && !$supplier->isActive()) {
            throw new ApiException(409, 'Supplier is inactive');
        }
        return $supplier;
    }

    private function ownedSupplier(?string $supplierId): Supplier
    {
        if ($supplierId === null || $supplierId === '') {
            throw new ApiException(403, 'Supplier scope is required');
        }
        return $this->supplierByReference($supplierId);
    }

    private function assertSupplierOwnership(string $role, ?string $supplierId, string $recordSupplierId): void
    {
        if ($role !== 'SUPPLIER_ADMIN') {
            return;
        }
        if ($supplierId === null || $supplierId === '') {
            throw new ApiException(403, 'Supplier scope is required');
        }
        $owned = $this->supplierByReference($supplierId)->getId();
        if (!hash_equals($owned, $recordSupplierId)) {
            throw new ApiException(404, 'Resource not found');
        }
    }

    private function dateFields(array $row, array $fields): array
    {
        foreach ($fields as $field) {
            if ($row[$field] instanceof DateTimeImmutable) {
                $row[$field] = $row[$field]->format('Y-m-d H:i:s');
            }
        }
        return $row;
    }

    private function requiredString(array $input, string $key, int $maxLength): string
    {
        $value = $input[$key] ?? null;
        if (!is_string($value) || trim($value) === '' || strlen(trim($value)) > $maxLength) {
            throw new ApiException(422, "{$key} must be a non-empty string of at most {$maxLength} characters");
        }
        return trim($value);
    }

    private function nullableString(array $input, string $key, int $maxLength): ?string
    {
        $value = $input[$key] ?? null;
        if ($value === null) {
            return null;
        }
        if (!is_string($value) || strlen($value) > $maxLength) {
            throw new ApiException(422, "{$key} must be a string of at most {$maxLength} characters or null");
        }
        return trim($value);
    }

    private function boolean(mixed $value, string $field): bool
    {
        if (!is_bool($value) && !in_array($value, [0, 1, '0', '1'], true)) {
            throw new ApiException(422, "{$field} must be a boolean");
        }
        return filter_var($value, FILTER_VALIDATE_BOOLEAN);
    }

    private function price(mixed $value): string
    {
        if (!is_string($value) && !is_int($value) && !is_float($value)) {
            throw new ApiException(422, 'price must be a non-negative decimal with at most two places');
        }
        $price = (string) $value;
        if (preg_match('/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/', $price) !== 1) {
            throw new ApiException(422, 'price must be a non-negative decimal with at most two places');
        }
        [$whole, $fraction] = array_pad(explode('.', $price, 2), 2, '');
        return $whole . '.' . str_pad($fraction, 2, '0');
    }

    private function warehouseId(mixed $value): string
    {
        if (!is_string($value) || trim($value) === '' || strlen(trim($value)) > 36) {
            throw new ApiException(422, 'warehouse_id must be a non-empty string of at most 36 characters');
        }
        return trim($value);
    }

    private function nonNegativeInteger(mixed $value, string $field): int
    {
        if ((!is_int($value) && !(is_string($value) && preg_match('/^\d+$/', $value) === 1))
            || (int) $value < 0 || (int) $value > 2147483647) {
            throw new ApiException(422, "{$field} must be a non-negative integer");
        }
        return (int) $value;
    }

    private function rejectUnknownFields(array $input, array $allowed): void
    {
        $unknown = array_diff(array_keys($input), $allowed);
        if ($unknown !== []) {
            throw new ApiException(422, 'Unknown field: ' . (string) reset($unknown));
        }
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
