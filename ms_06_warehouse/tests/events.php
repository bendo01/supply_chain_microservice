<?php
declare(strict_types=1);

require_once __DIR__ . '/../vendor/autoload.php';
require_once __DIR__ . '/../src/Http.php';
require_once __DIR__ . '/../src/Database.php';
require_once __DIR__ . '/../src/EventService.php';

use Warehouse\ApiException;
use Warehouse\Database;
use Warehouse\Entity\PurchaseRequest;
use Warehouse\Entity\Warehouse as WarehouseEntity;
use Warehouse\Entity\WarehouseStock;
use Warehouse\EventService;

function assertEventValue(mixed $expected, mixed $actual, string $message): void
{
    if ($expected !== $actual) {
        throw new RuntimeException(
            "{$message}: expected " . var_export($expected, true) . ', got ' . var_export($actual, true)
        );
    }
}

$legacy = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$legacy->exec('PRAGMA foreign_keys = ON');
$legacy->exec(
    "CREATE TABLE purchase_requests (
        id CHAR(36) NOT NULL PRIMARY KEY,
        po_id VARCHAR(128) NULL UNIQUE,
        supplier_id VARCHAR(128) NOT NULL,
        status TEXT CHECK (status IN ('REQUESTED', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'PARTIALLY_RECEIVED', 'RECEIVED'))
            NOT NULL DEFAULT 'REQUESTED',
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )"
);
$legacy->exec(
    'CREATE TABLE warehouses (
        id CHAR(36) NOT NULL PRIMARY KEY,
        code VARCHAR(64) NOT NULL UNIQUE,
        name VARCHAR(150) NOT NULL
    )'
);
$legacy->exec(
    'CREATE TABLE purchase_request_items (
        purchase_request_id CHAR(36) NOT NULL,
        warehouse_id CHAR(36) NOT NULL,
        product_id VARCHAR(128) NOT NULL,
        quantity INTEGER NOT NULL,
        PRIMARY KEY (purchase_request_id, warehouse_id, product_id),
        FOREIGN KEY (purchase_request_id) REFERENCES purchase_requests(id) ON DELETE CASCADE,
        FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT
    )'
);
$legacy->exec(
    "INSERT INTO warehouses (id, code, name) VALUES
     ('warehouse-1', 'WH-1', 'Warehouse 1')"
);
$legacy->exec(
    "INSERT INTO purchase_requests (id, supplier_id, status)
     VALUES ('request-before-migration', 'supplier-1', 'REQUESTED')"
);
$legacy->exec(
    'INSERT INTO purchase_request_items (purchase_request_id, warehouse_id, product_id, quantity)
     VALUES (\'request-before-migration\', \'warehouse-1\', \'SKU-1\', 2)'
);

assertEventValue(true, Database::migratePurchaseRequestCancellation($legacy), 'Legacy status should be migrated');
assertEventValue(
    'REQUESTED',
    $legacy->query("SELECT status FROM purchase_requests WHERE id = 'request-before-migration'")->fetchColumn(),
    'Migration should preserve existing request status'
);
assertEventValue(
    1,
    (int) $legacy->query("SELECT COUNT(*) FROM purchase_request_items WHERE purchase_request_id = 'request-before-migration'")->fetchColumn(),
    'Migration should preserve purchase request items'
);
assertEventValue(true, Database::migratePurchaseRequestReceipt($legacy), 'Legacy PO items should be migrated');
assertEventValue(
    0,
    (int) $legacy->query(
        "SELECT received_quantity FROM purchase_request_items
         WHERE purchase_request_id = 'request-before-migration'"
    )->fetchColumn(),
    'Migrated PO items should default received quantity to zero'
);
assertEventValue(false, Database::migratePurchaseRequestReceipt($legacy), 'Receipt migration should be idempotent');
$previousDbPath = getenv('DB_PATH');
putenv('DB_PATH=E:\\Warehouse\\warehouse.sqlite');
assertEventValue('E:\\Warehouse\\warehouse.sqlite', Database::path(), 'Windows absolute DB paths should be preserved');
if ($previousDbPath === false) {
    putenv('DB_PATH');
} else {
    putenv('DB_PATH=' . $previousDbPath);
}

$em = Database::createEntityManager(':memory:');
$em->getConnection()->getNativeConnection()->exec(
    (string) file_get_contents(__DIR__ . '/../database/schema.sql')
);
$em->persist(new PurchaseRequest('request-cancel', 'supplier-1', 'REQUESTED'));
$em->persist(new PurchaseRequest('request-confirmed', 'supplier-1', 'CONFIRMED'));
$em->persist(new WarehouseEntity('warehouse-1', 'WH-1', 'Warehouse 1', null));
$stock = new WarehouseStock('warehouse-1', 'SKU-1');
$stock->quantity = 10;
$em->persist($stock);
$em->flush();
$service = new EventService($em);
$cancellation = [
    'event_id' => 'event-cancel-1',
    'event_type' => 'po.cancelled',
    'payload' => [
        'po_id' => 'PO-1',
        'purchase_request_id' => 'request-cancel',
    ],
];
$result = $service->consume($cancellation);
assertEventValue(false, $result['duplicate'], 'First cancellation event should be applied');
assertEventValue(
    'CANCELLED',
    $em->getConnection()->fetchOne("SELECT status FROM purchase_requests WHERE id = 'request-cancel'"),
    'Cancellation should update the purchase request status'
);
$duplicate = $service->consume($cancellation);
assertEventValue(true, $duplicate['duplicate'], 'Duplicate cancellation should be acknowledged');

try {
    $service->consume([
        'event_id' => 'event-cancel-confirmed',
        'event_type' => 'po.cancelled',
        'payload' => [
            'po_id' => 'PO-2',
            'purchase_request_id' => 'request-confirmed',
        ],
    ]);
    throw new RuntimeException('Confirmed purchase request must not be cancellable');
} catch (ApiException $exception) {
    assertEventValue(409, $exception->status, 'Invalid cancellation should conflict');
}

$restockEvent = [
    'event_id' => 'event-restock-1',
    'event_type' => 'restock.requested',
    'payload' => [
        'restock_order_id' => 'retail-order-1',
        'warehouse_id' => 'warehouse-1',
        'retail_id' => 'retail-1',
        'items' => [['product_id' => 'SKU-1', 'quantity' => 3]],
    ],
];
assertEventValue(false, $service->consume($restockEvent)['duplicate'], 'Restock event should be applied');
assertEventValue(
    3,
    (int) $em->getConnection()->fetchOne(
        "SELECT reserved FROM warehouse_stocks WHERE warehouse_id = 'warehouse-1' AND product_id = 'SKU-1'"
    ),
    'Restock event should reserve available stock'
);
assertEventValue(
    1,
    (int) $em->getConnection()->fetchOne(
        "SELECT COUNT(*) FROM outbox_events WHERE event_type = 'shipment.requested'"
    ),
    'Reserved restock should publish a shipment request'
);
assertEventValue(true, $service->consume($restockEvent)['duplicate'], 'Repeated restock event should be deduplicated');
assertEventValue(
    1,
    (int) $em->getConnection()->fetchOne(
        "SELECT COUNT(*) FROM stock_movements WHERE movement_type = 'RESERVE' AND reference_id = 'retail-order-1'"
    ),
    'Duplicate restock should not create another movement'
);

$service->consume([
    'event_id' => 'event-shipment-1',
    'event_type' => 'shipment.shipped',
    'payload' => ['restock_order_id' => 'retail-order-1'],
]);
assertEventValue(
    7,
    (int) $em->getConnection()->fetchOne(
        "SELECT quantity FROM warehouse_stocks WHERE warehouse_id = 'warehouse-1' AND product_id = 'SKU-1'"
    ),
    'Shipment should deduct the reserved quantity'
);
assertEventValue(
    0,
    (int) $em->getConnection()->fetchOne(
        "SELECT reserved FROM warehouse_stocks WHERE warehouse_id = 'warehouse-1' AND product_id = 'SKU-1'"
    ),
    'Shipment should release its reservation'
);
assertEventValue(
    'SHIPPED',
    $em->getConnection()->fetchOne(
        "SELECT status FROM warehouse_restock_orders WHERE id = 'retail-order-1'"
    ),
    'Shipment should complete the restock order'
);

assertEventValue(
    2,
    (int) $em->getConnection()->fetchOne(
        "SELECT COUNT(*) FROM stock_movements
         WHERE reference_id = 'retail-order-1' AND movement_type IN ('OUT', 'RELEASE')"
    ),
    'Shipment should record both outgoing stock and released reservation'
);

$service->consume([
    'event_id' => 'event-restock-shortage',
    'event_type' => 'restock.requested',
    'payload' => [
        'restock_order_id' => 'retail-order-shortage',
        'warehouse_id' => 'warehouse-1',
        'retail_id' => 'retail-1',
        'items' => [['product_id' => 'SKU-1', 'quantity' => 20]],
    ],
]);
assertEventValue(
    'WAITING_SUPPLIER',
    $em->getConnection()->fetchOne(
        "SELECT status FROM warehouse_restock_orders WHERE id = 'retail-order-shortage'"
    ),
    'Insufficient stock should leave the order waiting'
);
assertEventValue(
    1,
    (int) $em->getConnection()->fetchOne(
        "SELECT COUNT(*) FROM outbox_events WHERE event_type = 'warehouse.stock.insufficient'"
    ),
    'Insufficient stock should publish a shortage event'
);

fwrite(STDOUT, "Warehouse event and cancellation checks passed\n");
