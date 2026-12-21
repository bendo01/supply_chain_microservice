-- SQLite schema for ms_04_retail (bun run setup-db).
CREATE TABLE IF NOT EXISTS retails (
  id VARCHAR(36) PRIMARY KEY,
  code VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  address TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS commodities (
  id VARCHAR(36) PRIMARY KEY,
  sku VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  unit VARCHAR(30) NOT NULL DEFAULT 'pcs',
  selling_price DECIMAL(14,2) NOT NULL,
  cost_price DECIMAL(14,2) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS retail_stocks (
  id VARCHAR(36) PRIMARY KEY,
  retail_id VARCHAR(36) NOT NULL REFERENCES retails(id),
  commodity_id VARCHAR(36) NOT NULL REFERENCES commodities(id),
  quantity INTEGER NOT NULL DEFAULT 0,
  reserved INTEGER NOT NULL DEFAULT 0,
  min_stock INTEGER NOT NULL DEFAULT 5,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (retail_id, commodity_id),
  CHECK (quantity >= 0 AND reserved >= 0 AND reserved <= quantity)
);

CREATE TABLE IF NOT EXISTS sales (
  id VARCHAR(36) PRIMARY KEY,
  retail_id VARCHAR(36) NOT NULL REFERENCES retails(id),
  cashier_name VARCHAR(100),
  payment_method VARCHAR(20) NOT NULL DEFAULT 'CASH',
  status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED',
  total DECIMAL(14,2) NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_sales_retail_created ON sales (retail_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sales_status ON sales (status);

CREATE TABLE IF NOT EXISTS sale_items (
  id VARCHAR(36) PRIMARY KEY,
  sale_id VARCHAR(36) NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  commodity_id VARCHAR(36) NOT NULL REFERENCES commodities(id),
  sku VARCHAR(50),
  name VARCHAR(150),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price DECIMAL(14,2) NOT NULL,
  unit_cost DECIMAL(14,2) NOT NULL,
  line_total DECIMAL(14,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items (sale_id);

CREATE TABLE IF NOT EXISTS restock_requests (
  id VARCHAR(36) PRIMARY KEY,
  retail_id VARCHAR(36) NOT NULL REFERENCES retails(id),
  requested_by VARCHAR(100),
  status VARCHAR(20) NOT NULL DEFAULT 'REQUESTED',
  note TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  received_at TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_restock_retail_status ON restock_requests (retail_id, status);

CREATE TABLE IF NOT EXISTS restock_request_items (
  id VARCHAR(36) PRIMARY KEY,
  restock_request_id VARCHAR(36) NOT NULL REFERENCES restock_requests(id) ON DELETE CASCADE,
  commodity_id VARCHAR(36) NOT NULL REFERENCES commodities(id),
  quantity INTEGER NOT NULL,
  received_quantity INTEGER NOT NULL DEFAULT 0,
  CHECK (quantity > 0 AND received_quantity >= 0)
);

CREATE TABLE IF NOT EXISTS stock_audit_logs (
  id VARCHAR(36) PRIMARY KEY,
  retail_id VARCHAR(36) NOT NULL REFERENCES retails(id),
  commodity_id VARCHAR(36) NOT NULL REFERENCES commodities(id),
  action VARCHAR(50) NOT NULL,
  reference_type VARCHAR(30),
  reference_id VARCHAR(36),
  quantity_change INTEGER NOT NULL,
  reserved_change INTEGER NOT NULL DEFAULT 0,
  before_quantity INTEGER NOT NULL,
  before_reserved INTEGER NOT NULL,
  after_quantity INTEGER NOT NULL,
  after_reserved INTEGER NOT NULL,
  actor VARCHAR(100),
  note TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_stock_audit_retail_created ON stock_audit_logs (retail_id, created_at);
CREATE INDEX IF NOT EXISTS idx_stock_audit_reference ON stock_audit_logs (reference_type, reference_id);
