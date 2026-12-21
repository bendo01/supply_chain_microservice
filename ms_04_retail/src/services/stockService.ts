import { randomUUID } from 'crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import db from '../config/db';
import { commodities, retailStocks, retails, stockAuditLogs } from '../database/schema';

interface StockInput {
  retailId?: string;
  commodityId?: string;
  quantity?: number | string | null;
  minStock?: number | string | null;
}

function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

async function listStocks({ retailId }: { retailId?: string } = {}) {
  return db.select({
    id: retailStocks.id,
    retail_id: retailStocks.retailId,
    retail_name: retails.name,
    commodity_id: retailStocks.commodityId,
    sku: commodities.sku,
    commodity_name: commodities.name,
    unit: commodities.unit,
    selling_price: commodities.sellingPrice,
    cost_price: commodities.costPrice,
    quantity: retailStocks.quantity,
    reserved: retailStocks.reserved,
    available: sql<number>`${retailStocks.quantity} - ${retailStocks.reserved}`,
    min_stock: retailStocks.minStock,
    updated_at: retailStocks.updatedAt
  })
    .from(retailStocks)
    .innerJoin(retails, eq(retailStocks.retailId, retails.id))
    .innerJoin(commodities, eq(retailStocks.commodityId, commodities.id))
    .where(retailId ? eq(retailStocks.retailId, retailId) : undefined)
    .orderBy(asc(retails.name), asc(commodities.name))
    .all();
}

async function upsertStock({ retailId, commodityId, quantity, minStock }: StockInput) {
  if (!retailId || !commodityId) throw httpError(400, 'retailId dan commodityId wajib diisi');

  const retail = db.select({ id: retails.id }).from(retails).where(eq(retails.id, retailId)).get();
  if (!retail) throw httpError(404, 'Retail tidak ditemukan');
  const commodity = db.select({ id: commodities.id })
    .from(commodities)
    .where(eq(commodities.id, commodityId))
    .get();
  if (!commodity) throw httpError(404, 'Barang/komoditas tidak ditemukan');

  const existing = db.select().from(retailStocks).where(and(
    eq(retailStocks.retailId, retailId),
    eq(retailStocks.commodityId, commodityId)
  )).get();

  if (existing) {
    const newQty = quantity == null ? existing.quantity : Number(quantity);
    const newMin = minStock == null ? null : Number(minStock);
    if (!Number.isInteger(newQty) || newQty < 0) throw httpError(400, 'quantity harus bilangan bulat >= 0');
    if (newQty < existing.reserved) throw httpError(409, 'quantity tidak boleh lebih kecil dari reserved');
    if (newMin != null && (!Number.isInteger(newMin) || newMin < 0)) throw httpError(400, 'minStock harus bilangan bulat >= 0');
    db.update(retailStocks).set({
      quantity: newQty,
      ...(newMin == null ? {} : { minStock: newMin }),
      updatedAt: sql`CURRENT_TIMESTAMP`
    }).where(eq(retailStocks.id, existing.id)).run();
    if (newQty !== existing.quantity) {
      db.insert(stockAuditLogs).values({
        id: randomUUID(), retailId, commodityId,
        action: 'STOCK_ADJUSTED', referenceType: 'STOCK', referenceId: existing.id,
        quantityChange: newQty - existing.quantity, reservedChange: 0,
        beforeQuantity: existing.quantity, beforeReserved: existing.reserved,
        afterQuantity: newQty, afterReserved: existing.reserved,
        actor: 'MANUAL'
      }).run();
    }
    return { id: existing.id, retail_id: retailId, commodity_id: commodityId, quantity: newQty };
  }

  const qty = quantity == null ? 0 : Number(quantity);
  const min = minStock == null ? 5 : Number(minStock);
  if (!Number.isInteger(qty) || qty < 0) throw httpError(400, 'quantity harus bilangan bulat >= 0');
  if (!Number.isInteger(min) || min < 0) throw httpError(400, 'minStock harus bilangan bulat >= 0');
  const id = randomUUID();
  db.insert(retailStocks).values({
    id,
    retailId,
    commodityId,
    quantity: qty,
    reserved: 0,
    minStock: min
  }).run();
  if (qty !== 0) {
    db.insert(stockAuditLogs).values({
      id: randomUUID(), retailId, commodityId,
      action: 'STOCK_ADJUSTED', referenceType: 'STOCK', referenceId: id,
      quantityChange: qty, reservedChange: 0,
      beforeQuantity: 0, beforeReserved: 0,
      afterQuantity: qty, afterReserved: 0,
      actor: 'MANUAL'
    }).run();
  }
  return { id, retail_id: retailId, commodity_id: commodityId, quantity: qty, min_stock: min };
}

export { listStocks, upsertStock, httpError };
