-- SQLite schema. Create the database with: php bin/setup-db.php

CREATE TABLE IF NOT EXISTS warehouses (
  id CHAR(36) NOT NULL PRIMARY KEY,
  code VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  address VARCHAR(500) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS warehouse_stocks (
  warehouse_id CHAR(36) NOT NULL,
  product_id VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (warehouse_id, product_id),
  CONSTRAINT fk_stock_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT,
  CONSTRAINT chk_stock_reserved CHECK (reserved <= quantity)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id CHAR(36) NOT NULL PRIMARY KEY,
  warehouse_id CHAR(36) NOT NULL,
  product_id VARCHAR(128) NOT NULL,
  movement_type TEXT CHECK (movement_type IN ('IN', 'OUT', 'RESERVE', 'RELEASE')) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  reference_type VARCHAR(40) NOT NULL,
  reference_id VARCHAR(128) NOT NULL,
  quantity_before INTEGER NOT NULL CHECK (quantity_before >= 0),
  quantity_after INTEGER NOT NULL CHECK (quantity_after >= 0),
  reserved_before INTEGER NOT NULL CHECK (reserved_before >= 0),
  reserved_after INTEGER NOT NULL CHECK (reserved_after >= 0),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_movement_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS warehouse_restock_orders (
  id VARCHAR(128) NOT NULL PRIMARY KEY,
  warehouse_id CHAR(36) NOT NULL,
  retail_id VARCHAR(128) NOT NULL,
  status TEXT CHECK (status IN ('WAITING_SUPPLIER', 'RESERVED', 'SHIPPED', 'REJECTED')) NOT NULL,
  rejection_reason VARCHAR(500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_restock_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS warehouse_restock_order_items (
  restock_order_id VARCHAR(128) NOT NULL,
  product_id VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (restock_order_id, product_id),
  CONSTRAINT fk_restock_item_order FOREIGN KEY (restock_order_id)
    REFERENCES warehouse_restock_orders(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS purchase_requests (
  id CHAR(36) NOT NULL PRIMARY KEY,
  po_id VARCHAR(128) NULL UNIQUE,
  supplier_id VARCHAR(128) NOT NULL,
  status TEXT CHECK (status IN ('REQUESTED', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'PARTIALLY_RECEIVED', 'RECEIVED'))
    NOT NULL DEFAULT 'REQUESTED',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS purchase_request_items (
  purchase_request_id CHAR(36) NOT NULL,
  warehouse_id CHAR(36) NOT NULL,
  product_id VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  received_quantity INTEGER NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
  PRIMARY KEY (purchase_request_id, warehouse_id, product_id),
  CONSTRAINT chk_received_le_ordered CHECK (received_quantity <= quantity),
  CONSTRAINT fk_purchase_item_request FOREIGN KEY (purchase_request_id)
    REFERENCES purchase_requests(id) ON DELETE CASCADE,
  CONSTRAINT fk_purchase_item_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS goods_receipts (
  id CHAR(36) NOT NULL PRIMARY KEY,
  purchase_request_id CHAR(36) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_goods_receipt_request FOREIGN KEY (purchase_request_id)
    REFERENCES purchase_requests(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS goods_receipt_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goods_receipt_id CHAR(36) NOT NULL,
  warehouse_id CHAR(36) NOT NULL,
  product_id VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  CONSTRAINT fk_goods_receipt_item_receipt FOREIGN KEY (goods_receipt_id)
    REFERENCES goods_receipts(id) ON DELETE CASCADE,
  CONSTRAINT fk_goods_receipt_item_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS processed_events (
  event_id VARCHAR(128) NOT NULL PRIMARY KEY,
  event_type VARCHAR(100) NOT NULL,
  processed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS outbox_events (
  id CHAR(36) NOT NULL PRIMARY KEY,
  event_type VARCHAR(100) NOT NULL,
  payload JSON NOT NULL,
  status TEXT CHECK (status IN ('PENDING', 'SENT')) NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  locked_until TIMESTAMP NULL,
  last_error VARCHAR(1000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TIMESTAMP NULL
);

CREATE INDEX IF NOT EXISTS idx_movement_product ON stock_movements (warehouse_id, product_id, created_at);
CREATE INDEX IF NOT EXISTS idx_movement_reference ON stock_movements (reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_restock_status ON warehouse_restock_orders (status, created_at);
CREATE INDEX IF NOT EXISTS idx_purchase_status ON purchase_requests (status, created_at);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox_events (status, available_at, locked_until);

CREATE TRIGGER IF NOT EXISTS trg_warehouses_updated_at AFTER UPDATE ON warehouses
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE warehouses SET updated_at = CURRENT_TIMESTAMP WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER IF NOT EXISTS trg_warehouse_stocks_updated_at AFTER UPDATE ON warehouse_stocks
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE warehouse_stocks SET updated_at = CURRENT_TIMESTAMP WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER IF NOT EXISTS trg_warehouse_restock_orders_updated_at AFTER UPDATE ON warehouse_restock_orders
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE warehouse_restock_orders SET updated_at = CURRENT_TIMESTAMP WHERE rowid = NEW.rowid;
END;

CREATE TRIGGER IF NOT EXISTS trg_purchase_requests_updated_at AFTER UPDATE ON purchase_requests
WHEN NEW.updated_at = OLD.updated_at
BEGIN
  UPDATE purchase_requests SET updated_at = CURRENT_TIMESTAMP WHERE rowid = NEW.rowid;
END;
