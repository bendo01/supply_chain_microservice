import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import db from '../config/db';
import { commodities, retailStocks, retails, saleItems, sales } from '../database/schema';

interface DashboardFilters {
  retailId?: string;
  from?: string;
  to?: string;
}

function saleConditions({ from, to, retailId }: DashboardFilters) {
  const conditions = [eq(sales.status, 'COMPLETED')];
  if (retailId) conditions.push(eq(sales.retailId, retailId));
  if (from) conditions.push(gte(sales.createdAt, from));
  if (to) conditions.push(lte(sales.createdAt, to));
  return and(...conditions);
}

async function getOverview({ retailId, from, to }: DashboardFilters = {}) {
  const where = saleConditions({ retailId, from, to });
  const totals = db.select({
    transaction_count: sql<number>`COUNT(*)`,
    revenue: sql<number>`COALESCE(SUM(${sales.total}), 0)`,
    avg_transaction: sql<number>`COALESCE(AVG(${sales.total}), 0)`
  }).from(sales).where(where).get();

  const profit = db.select({
    cogs: sql<number>`COALESCE(SUM(${saleItems.unitCost} * ${saleItems.quantity}), 0)`,
    profit: sql<number>`COALESCE(SUM((${saleItems.unitPrice} - ${saleItems.unitCost}) * ${saleItems.quantity}), 0)`,
    items_sold: sql<number>`COALESCE(SUM(${saleItems.quantity}), 0)`
  }).from(sales)
    .innerJoin(saleItems, eq(saleItems.saleId, sales.id))
    .where(saleConditions({ retailId, from, to }))
    .get();

  const daily = db.select({
    day: sql<string>`DATE(${sales.createdAt})`,
    transactions: sql<number>`COUNT(*)`,
    revenue: sql<number>`COALESCE(SUM(${sales.total}), 0)`
  }).from(sales)
    .where(where)
    .groupBy(sql`DATE(${sales.createdAt})`)
    .orderBy(desc(sql`DATE(${sales.createdAt})`))
    .limit(30)
    .all();

  const lowConditions = [sql`${retailStocks.quantity} <= ${retailStocks.minStock}`];
  if (retailId) lowConditions.push(eq(retailStocks.retailId, retailId));
  const lowStocks = db.select({
    retail_id: retailStocks.retailId,
    retail_name: retails.name,
    commodity_id: retailStocks.commodityId,
    commodity_name: commodities.name,
    quantity: retailStocks.quantity,
    min_stock: retailStocks.minStock,
    available: sql<number>`${retailStocks.quantity} - ${retailStocks.reserved}`
  }).from(retailStocks)
    .innerJoin(retails, eq(retailStocks.retailId, retails.id))
    .innerJoin(commodities, eq(retailStocks.commodityId, commodities.id))
    .where(and(...lowConditions))
    .orderBy(
      sql`(${retailStocks.quantity} - ${retailStocks.minStock})`,
      commodities.name
    )
    .limit(20)
    .all();

  return {
    filters: { retail_id: retailId || null, from: from || null, to: to || null },
    summary: {
      transaction_count: Number(totals?.transaction_count || 0),
      revenue: Number(totals?.revenue || 0),
      average_transaction: Number(totals?.avg_transaction || 0),
      cogs: Number(profit?.cogs || 0),
      profit: Number(profit?.profit || 0),
      items_sold: Number(profit?.items_sold || 0)
    },
    daily,
    low_stocks: lowStocks
  };
}

async function getProfitByRetail({ from, to }: Pick<DashboardFilters, 'from' | 'to'> = {}) {
  const conditions = [eq(sales.status, 'COMPLETED')];
  if (from) conditions.push(gte(sales.createdAt, from));
  if (to) conditions.push(lte(sales.createdAt, to));

  return db.select({
    retail_id: sales.retailId,
    code: retails.code,
    retail_name: retails.name,
    transaction_count: sql<number>`COUNT(DISTINCT ${sales.id})`,
    revenue: sql<number>`COALESCE(SUM(${saleItems.lineTotal}), 0)`,
    cogs: sql<number>`COALESCE(SUM(${saleItems.unitCost} * ${saleItems.quantity}), 0)`,
    profit: sql<number>`COALESCE(SUM((${saleItems.unitPrice} - ${saleItems.unitCost}) * ${saleItems.quantity}), 0)`
  }).from(sales)
    .innerJoin(retails, eq(sales.retailId, retails.id))
    .innerJoin(saleItems, eq(saleItems.saleId, sales.id))
    .where(and(...conditions))
    .groupBy(sales.retailId, retails.code, retails.name)
    .orderBy(desc(sql`COALESCE(SUM((${saleItems.unitPrice} - ${saleItems.unitCost}) * ${saleItems.quantity}), 0)`))
    .all();
}

async function getItemAnalysis({ retailId, from, to, limit = 20 }: DashboardFilters & { limit?: number | string } = {}) {
  const conditions = [eq(sales.status, 'COMPLETED')];
  if (retailId) conditions.push(eq(sales.retailId, retailId));
  if (from) conditions.push(gte(sales.createdAt, from));
  if (to) conditions.push(lte(sales.createdAt, to));
  const safeLimit = Math.min(Number(limit) || 20, 100);

  return db.select({
    commodity_id: saleItems.commodityId,
    sku: saleItems.sku,
    name: saleItems.name,
    qty_sold: sql<number>`SUM(${saleItems.quantity})`,
    revenue: sql<number>`SUM(${saleItems.lineTotal})`,
    cogs: sql<number>`SUM(${saleItems.unitCost} * ${saleItems.quantity})`,
    profit: sql<number>`SUM((${saleItems.unitPrice} - ${saleItems.unitCost}) * ${saleItems.quantity})`
  }).from(sales)
    .innerJoin(saleItems, eq(saleItems.saleId, sales.id))
    .where(and(...conditions))
    .groupBy(saleItems.commodityId, saleItems.sku, saleItems.name)
    .orderBy(desc(sql`SUM(${saleItems.quantity})`))
    .limit(safeLimit)
    .all();
}

export { getOverview, getProfitByRetail, getItemAnalysis };
