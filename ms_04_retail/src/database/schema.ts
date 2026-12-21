import { relations, sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex
} from 'drizzle-orm/sqlite-core';

export const retails = sqliteTable('retails', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  address: text('address'),
  isActive: integer('is_active').notNull().default(1),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').notNull().default(sql`CURRENT_TIMESTAMP`)
});

export const commodities = sqliteTable('commodities', {
  id: text('id').primaryKey(),
  sku: text('sku').notNull().unique(),
  name: text('name').notNull(),
  unit: text('unit').notNull().default('pcs'),
  sellingPrice: real('selling_price').notNull(),
  costPrice: real('cost_price').notNull(),
  isActive: integer('is_active').notNull().default(1),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').notNull().default(sql`CURRENT_TIMESTAMP`)
});

export const retailStocks = sqliteTable('retail_stocks', {
  id: text('id').primaryKey(),
  retailId: text('retail_id').notNull().references(() => retails.id),
  commodityId: text('commodity_id').notNull().references(() => commodities.id),
  quantity: integer('quantity').notNull().default(0),
  reserved: integer('reserved').notNull().default(0),
  minStock: integer('min_stock').notNull().default(5),
  updatedAt: text('updated_at').notNull().default(sql`CURRENT_TIMESTAMP`)
}, (table) => [
  uniqueIndex('idx_retail_stocks_retail_commodity').on(table.retailId, table.commodityId),
  check('retail_stocks_quantity_check', sql`${table.quantity} >= 0 AND ${table.reserved} >= 0 AND ${table.reserved} <= ${table.quantity}`)
]);

export const sales = sqliteTable('sales', {
  id: text('id').primaryKey(),
  retailId: text('retail_id').notNull().references(() => retails.id),
  cashierName: text('cashier_name'),
  paymentMethod: text('payment_method').notNull().default('CASH'),
  status: text('status').notNull().default('COMPLETED'),
  total: real('total').notNull().default(0),
  notes: text('notes'),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
  completedAt: text('completed_at')
}, (table) => [
  index('idx_sales_retail_created').on(table.retailId, table.createdAt),
  index('idx_sales_status').on(table.status)
]);

export const saleItems = sqliteTable('sale_items', {
  id: text('id').primaryKey(),
  saleId: text('sale_id').notNull().references(() => sales.id, { onDelete: 'cascade' }),
  commodityId: text('commodity_id').notNull().references(() => commodities.id),
  sku: text('sku'),
  name: text('name'),
  quantity: integer('quantity').notNull(),
  unitPrice: real('unit_price').notNull(),
  unitCost: real('unit_cost').notNull(),
  lineTotal: real('line_total').notNull()
}, (table) => [
  index('idx_sale_items_sale').on(table.saleId),
  check('sale_items_quantity_check', sql`${table.quantity} > 0`)
]);

export const restockRequests = sqliteTable('restock_requests', {
  id: text('id').primaryKey(),
  retailId: text('retail_id').notNull().references(() => retails.id),
  requestedBy: text('requested_by'),
  status: text('status').notNull().default('REQUESTED'),
  note: text('note'),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text('updated_at').notNull().default(sql`CURRENT_TIMESTAMP`),
  receivedAt: text('received_at')
}, (table) => [
  index('idx_restock_retail_status').on(table.retailId, table.status)
]);

export const restockRequestItems = sqliteTable('restock_request_items', {
  id: text('id').primaryKey(),
  restockRequestId: text('restock_request_id').notNull().references(() => restockRequests.id, { onDelete: 'cascade' }),
  commodityId: text('commodity_id').notNull().references(() => commodities.id),
  quantity: integer('quantity').notNull(),
  receivedQuantity: integer('received_quantity').notNull().default(0)
}, (table) => [
  check('restock_request_items_quantity_check', sql`${table.quantity} > 0 AND ${table.receivedQuantity} >= 0`)
]);

export const retailRelations = relations(retails, ({ many }) => ({
  stocks: many(retailStocks),
  sales: many(sales),
  restockRequests: many(restockRequests)
}));

export const commodityRelations = relations(commodities, ({ many }) => ({
  stocks: many(retailStocks),
  saleItems: many(saleItems),
  restockItems: many(restockRequestItems)
}));

export const retailStockRelations = relations(retailStocks, ({ one }) => ({
  retail: one(retails, { fields: [retailStocks.retailId], references: [retails.id] }),
  commodity: one(commodities, { fields: [retailStocks.commodityId], references: [commodities.id] })
}));

export const stockAuditLogs = sqliteTable('stock_audit_logs', {
  id: text('id').primaryKey(),
  retailId: text('retail_id').notNull().references(() => retails.id),
  commodityId: text('commodity_id').notNull().references(() => commodities.id),
  action: text('action').notNull(),
  referenceType: text('reference_type'),
  referenceId: text('reference_id'),
  quantityChange: integer('quantity_change').notNull(),
  reservedChange: integer('reserved_change').notNull().default(0),
  beforeQuantity: integer('before_quantity').notNull(),
  beforeReserved: integer('before_reserved').notNull(),
  afterQuantity: integer('after_quantity').notNull(),
  afterReserved: integer('after_reserved').notNull(),
  actor: text('actor'),
  note: text('note'),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`)
}, (table) => [
  index('idx_stock_audit_retail_created').on(table.retailId, table.createdAt),
  index('idx_stock_audit_reference').on(table.referenceType, table.referenceId)
]);

export const saleRelations = relations(sales, ({ one, many }) => ({
  retail: one(retails, { fields: [sales.retailId], references: [retails.id] }),
  items: many(saleItems)
}));

export const saleItemRelations = relations(saleItems, ({ one }) => ({
  sale: one(sales, { fields: [saleItems.saleId], references: [sales.id] }),
  commodity: one(commodities, { fields: [saleItems.commodityId], references: [commodities.id] })
}));

export const restockRequestRelations = relations(restockRequests, ({ one, many }) => ({
  retail: one(retails, { fields: [restockRequests.retailId], references: [retails.id] }),
  items: many(restockRequestItems)
}));

export const restockRequestItemRelations = relations(restockRequestItems, ({ one }) => ({
  request: one(restockRequests, {
    fields: [restockRequestItems.restockRequestId],
    references: [restockRequests.id]
  }),
  commodity: one(commodities, {
    fields: [restockRequestItems.commodityId],
    references: [commodities.id]
  })
}));
