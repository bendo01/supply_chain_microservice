<?php
declare(strict_types=1);

require_once __DIR__ . '/../vendor/autoload.php';
require_once __DIR__ . '/../src/Http.php';
require_once __DIR__ . '/../src/Database.php';
require_once __DIR__ . '/../src/WarehouseService.php';

use Warehouse\Database;
use Warehouse\Entity\OutboxEvent;
use Warehouse\WarehouseService;

function assertWarehouseValue(mixed $expected, mixed $actual, string $message): void
{
    if ($expected !== $actual) {
        throw new RuntimeException(
            "{$message}: expected " . var_export($expected, true) . ', got ' . var_export($actual, true)
        );
    }
}

$em = Database::createEntityManager(':memory:');
$em->getConnection()->getNativeConnection()->exec(
    (string) file_get_contents(__DIR__ . '/../database/schema.sql')
);
$em->getConnection()->getNativeConnection()->exec(
    (string) file_get_contents(__DIR__ . '/../database/seed.sql')
);
$service = new WarehouseService($em);

$stocks = $service->listStocks([
    'warehouse_id' => '20000000-0000-4000-8000-000000000001',
    'product_id' => '50000000-0000-4000-8000-000000000003',
]);
assertWarehouseValue(1, count($stocks), 'ORM stock query should honor filters');
assertWarehouseValue(40, (int) $stocks[0]['available'], 'Available quantity should be calculated');

$adjusted = $service->adjustStock([
    'warehouse_id' => '20000000-0000-4000-8000-000000000001',
    'product_id' => '50000000-0000-4000-8000-000000000003',
    'quantity_delta' => 5,
    'min_stock' => 55,
    'reason' => 'ORM integration test',
]);
assertWarehouseValue(45, $adjusted['available'], 'Stock adjustment should update available quantity');
assertWarehouseValue(55, $adjusted['min_stock'], 'Stock adjustment should update the minimum stock level');

$newWarehouse = $service->createWarehouse([
    'code' => 'WH-TEST',
    'name' => 'ORM Test Warehouse',
    'address' => 'Test address',
]);
assertWarehouseValue('WH-TEST', $newWarehouse['code'], 'Warehouse should be created through ORM');
$updatedWarehouse = $service->updateWarehouse($newWarehouse['id'], ['is_active' => false]);
assertWarehouseValue(0, $updatedWarehouse['is_active'], 'Warehouse should update through ORM');

$purchaseRequest = $service->createPurchaseRequest([
    'supplier_id' => 'SUP-TEST',
    'warehouse_id' => '20000000-0000-4000-8000-000000000001',
    'items' => [['product_id' => 'SKU-TEST', 'quantity' => 2]],
]);
assertWarehouseValue('REQUESTED', $purchaseRequest['status'], 'Purchase request should be persisted by ORM');
assertWarehouseValue(
    1,
    count($service->listPurchaseRequests(['supplier_id' => 'SUP-TEST'])),
    'Purchase request query should filter by supplier'
);

$partial = $service->receiveGoods([
    'po_id' => '90000000-0000-4000-8000-000000000001',
    'items' => [[
        'product_id' => '50000000-0000-4000-8000-000000000003',
        'quantity' => 40,
    ]],
]);
assertWarehouseValue(
    'PARTIALLY_RECEIVED',
    $em->getConnection()->fetchOne(
        "SELECT status FROM purchase_requests
         WHERE po_id = '90000000-0000-4000-8000-000000000001'"
    ),
    'Partial goods receipt should update PO status'
);
assertWarehouseValue(
    85,
    (int) $em->getConnection()->fetchOne(
        "SELECT quantity FROM warehouse_stocks
         WHERE product_id = '50000000-0000-4000-8000-000000000003'"
    ),
    'Partial goods receipt should increase on-hand stock'
);
assertWarehouseValue(
    'WAITING_SUPPLIER',
    $em->getConnection()->fetchOne(
        "SELECT status FROM warehouse_restock_orders
         WHERE id = '70000000-0000-4000-8000-000000000002'"
    ),
    'Partial receipt should not reserve insufficient waiting stock'
);
assertWarehouseValue(
    1,
    (int) $em->getConnection()->fetchOne(
        "SELECT COUNT(*) FROM stock_movements
         WHERE reference_type = 'GOODS_RECEIPT' AND reference_id = ?",
        [$partial['id']]
    ),
    'Goods receipt should create an IN movement'
);

$full = $service->receiveGoods([
    'po_id' => '90000000-0000-4000-8000-000000000001',
    'items' => [[
        'product_id' => '50000000-0000-4000-8000-000000000003',
        'quantity' => 60,
    ]],
]);
assertWarehouseValue(
    'RECEIVED',
    $em->getConnection()->fetchOne(
        "SELECT status FROM purchase_requests
         WHERE po_id = '90000000-0000-4000-8000-000000000001'"
    ),
    'Full goods receipt should close the PO'
);
assertWarehouseValue(
    'RESERVED',
    $em->getConnection()->fetchOne(
        "SELECT status FROM warehouse_restock_orders
         WHERE id = '70000000-0000-4000-8000-000000000002'"
    ),
    'Full receipt should reserve and retry the waiting restock order'
);
assertWarehouseValue(
    100,
    (int) $em->getConnection()->fetchOne(
        "SELECT reserved FROM warehouse_stocks
         WHERE product_id = '50000000-0000-4000-8000-000000000003'"
    ),
    'Retry should reserve the complete waiting restock quantity'
);
assertWarehouseValue(
    1,
    (int) $em->getConnection()->fetchOne(
        "SELECT COUNT(*) FROM stock_movements
         WHERE movement_type = 'RESERVE'
         AND reference_id = '70000000-0000-4000-8000-000000000002'"
    ),
    'Waiting restock retry should create a RESERVE movement'
);
assertWarehouseValue(
    1,
    count($em->getRepository(OutboxEvent::class)->findBy(['eventType' => 'shipment.requested'])),
    'Waiting order should publish exactly one shipment request'
);

fwrite(STDOUT, "Warehouse goods receipt and waiting restock checks passed\n");
