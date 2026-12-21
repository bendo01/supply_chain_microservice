import { randomUUID } from 'crypto';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import db from '../config/db';
import { commodities, retailStocks, retails, saleItems, sales, stockAuditLogs } from '../database/schema';
import { httpError } from './stockService';

interface SaleItemInput {
  commodity_id?: string;
  commodityId?: string;
  quantity?: number | string;
  qty?: number | string;
}

interface SalePayload {
  retail_id?: string;
  retailId?: string;
  cashier_name?: string;
  cashierName?: string;
  payment_method?: string;
  paymentMethod?: string;
  status?: string;
  items?: SaleItemInput[];
  commodity_id?: string;
  quantity?: number | string;
  qty?: number | string;
}

function normalizeItems(body: SalePayload): SaleItemInput[] {
  if (Array.isArray(body.items) && body.items.length) return body.items;
  if (body.commodity_id && body.quantity != null) {
    return [{ commodity_id: body.commodity_id, quantity: body.quantity }];
  }
  return [];
}

async function createSale(payload: SalePayload) {
  const retailId = payload.retail_id || payload.retailId;
  const cashierName = payload.cashier_name || payload.cashierName || 'Kasir';
  const paymentMethod = String(payload.payment_method || payload.paymentMethod || 'CASH').toUpperCase();
  const requestedStatus = String(payload.status || 'COMPLETED').toUpperCase();
  const status = requestedStatus === 'PENDING' ? 'PENDING' : 'COMPLETED';
  const itemsIn = normalizeItems(payload);

  if (!retailId) throw httpError(400, 'retail_id wajib diisi');
  if (!itemsIn.length) throw httpError(400, 'Item penjualan tidak boleh kosong');

  const qtyMap = new Map<string, number>();
  for (const item of itemsIn) {
    const cid = item.commodity_id || item.commodityId;
    const qty = Number(item.quantity ?? item.qty);
    if (!cid || !Number.isInteger(qty) || qty <= 0) {
      throw httpError(400, 'Setiap item harus memiliki commodity_id dan quantity bulat > 0');
    }
    qtyMap.set(cid, (qtyMap.get(cid) || 0) + qty);
  }
  const commodityIds = [...qtyMap.keys()];

  const { saleId, warnings } = db.transaction((tx) => {
    const retail = tx.select({ id: retails.id, isActive: retails.isActive })
      .from(retails)
      .where(eq(retails.id, retailId))
      .get();
    if (!retail || !retail.isActive) throw httpError(404, 'Retail tidak ditemukan atau tidak aktif');

    const commodityRows = tx.select().from(commodities)
      .where(inArray(commodities.id, commodityIds))
      .all();
    if (commodityRows.length !== commodityIds.length) throw httpError(404, 'Ada barang yang tidak ditemukan');
    const commMap = new Map(commodityRows.map((commodity) => [commodity.id, commodity]));

    const stockRows = tx.select().from(retailStocks).where(and(
      eq(retailStocks.retailId, retailId),
      inArray(retailStocks.commodityId, commodityIds)
    )).all();
    const stockMap = new Map(stockRows.map((stock) => [stock.commodityId, stock]));

    const prepared: Array<{
      cid: string;
      qty: number;
      comm: typeof commodities.$inferSelect;
      stock: typeof retailStocks.$inferSelect;
      unitPrice: number;
      unitCost: number;
      lineTotal: number;
    }> = [];
    let total = 0;
    for (const [cid, qty] of qtyMap.entries()) {
      const comm = commMap.get(cid);
      if (!comm || !comm.isActive) throw httpError(400, `Barang ${cid} tidak aktif`);
      const stock = stockMap.get(cid);
      if (!stock) throw httpError(404, `Stok barang ${comm.name} belum terdaftar di retail ini`);
      const available = stock.quantity - stock.reserved;
      if (available < qty) throw httpError(409, `Stok ${comm.name} tidak mencukupi (tersedia ${available})`);
      const unitPrice = Number(comm.sellingPrice);
      const unitCost = Number(comm.costPrice);
      const lineTotal = unitPrice * qty;
      total += lineTotal;
      prepared.push({ cid, qty, comm, stock, unitPrice, unitCost, lineTotal });
    }

    const id = randomUUID();
    tx.insert(sales).values({
      id,
      retailId,
      cashierName,
      paymentMethod,
      status,
      total,
      completedAt: status === 'COMPLETED' ? sql`CURRENT_TIMESTAMP` : null
    }).run();

    for (const item of prepared) {
      if (status === 'COMPLETED') {
        tx.update(retailStocks).set({
          quantity: sql`${retailStocks.quantity} - ${item.qty}`,
          updatedAt: sql`CURRENT_TIMESTAMP`
        }).where(eq(retailStocks.id, item.stock.id)).run();
        tx.insert(stockAuditLogs).values({
          id: randomUUID(), retailId, commodityId: item.cid,
          action: 'SALE_COMPLETED', referenceType: 'SALE', referenceId: id,
          quantityChange: -item.qty, reservedChange: 0,
          beforeQuantity: item.stock.quantity, beforeReserved: item.stock.reserved,
          afterQuantity: item.stock.quantity - item.qty, afterReserved: item.stock.reserved,
          actor: cashierName
        }).run();
      } else {
        tx.update(retailStocks).set({
          reserved: sql`${retailStocks.reserved} + ${item.qty}`,
          updatedAt: sql`CURRENT_TIMESTAMP`
        }).where(eq(retailStocks.id, item.stock.id)).run();
        tx.insert(stockAuditLogs).values({
          id: randomUUID(), retailId, commodityId: item.cid,
          action: 'SALE_RESERVED', referenceType: 'SALE', referenceId: id,
          quantityChange: 0, reservedChange: item.qty,
          beforeQuantity: item.stock.quantity, beforeReserved: item.stock.reserved,
          afterQuantity: item.stock.quantity, afterReserved: item.stock.reserved + item.qty,
          actor: cashierName
        }).run();
      }

      tx.insert(saleItems).values({
        id: randomUUID(),
        saleId: id,
        commodityId: item.cid,
        sku: item.comm.sku,
        name: item.comm.name,
        quantity: item.qty,
        unitPrice: item.unitPrice,
        unitCost: item.unitCost,
        lineTotal: item.lineTotal
      }).run();
    }

    const lowStockWarnings = status === 'COMPLETED'
      ? prepared.flatMap((item) => {
        const remaining = item.stock.quantity - item.qty;
        return remaining <= item.stock.minStock
          ? [{
            commodity_id: item.cid,
            name: item.comm.name,
            quantity: remaining,
            min_stock: item.stock.minStock,
            message: 'Stok menipis/habis, pertimbangkan restock'
          }]
          : [];
      })
      : [];

    return { saleId: id, warnings: lowStockWarnings };
  });

  const sale = await getSaleById(saleId);
  if (!sale) throw new Error('Transaksi tidak ditemukan setelah dibuat');
  return { sale, warnings };
}

async function listSales({ retailId, status, from, to, limit = 100 }: {
  retailId?: string;
  status?: string;
  from?: string;
  to?: string;
  limit?: number | string;
} = {}) {
  const conditions = [];
  if (retailId) conditions.push(eq(sales.retailId, retailId));
  if (status) conditions.push(eq(sales.status, String(status).toUpperCase()));
  if (from) conditions.push(gte(sales.createdAt, from));
  if (to) conditions.push(lte(sales.createdAt, to));

  const itemCounts = db.select({
    saleId: saleItems.saleId,
    itemCount: sql<number>`COUNT(*)`.as('item_count')
  }).from(saleItems).groupBy(saleItems.saleId).as('item_counts');

  return db.select({
    id: sales.id,
    retail_id: sales.retailId,
    cashier_name: sales.cashierName,
    payment_method: sales.paymentMethod,
    status: sales.status,
    total: sales.total,
    notes: sales.notes,
    created_at: sales.createdAt,
    completed_at: sales.completedAt,
    retail_name: retails.name,
    item_count: sql<number>`COALESCE(${itemCounts.itemCount}, 0)`
  }).from(sales)
    .innerJoin(retails, eq(sales.retailId, retails.id))
    .leftJoin(itemCounts, eq(itemCounts.saleId, sales.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(sales.createdAt))
    .limit(Math.min(Number(limit) || 100, 500))
    .all();
}

async function getSaleById(id: string) {
  const sale = db.select({
    id: sales.id,
    retail_id: sales.retailId,
    cashier_name: sales.cashierName,
    payment_method: sales.paymentMethod,
    status: sales.status,
    total: sales.total,
    notes: sales.notes,
    created_at: sales.createdAt,
    completed_at: sales.completedAt,
    retail_name: retails.name,
    retail_code: retails.code
  }).from(sales)
    .innerJoin(retails, eq(sales.retailId, retails.id))
    .where(eq(sales.id, id))
    .get();
  if (!sale) return null;

  const items = db.select({
    id: saleItems.id,
    commodity_id: saleItems.commodityId,
    sku: saleItems.sku,
    name: saleItems.name,
    quantity: saleItems.quantity,
    unit_price: saleItems.unitPrice,
    unit_cost: saleItems.unitCost,
    line_total: saleItems.lineTotal
  }).from(saleItems)
    .where(eq(saleItems.saleId, id))
    .orderBy(asc(saleItems.name))
    .all();
  return { ...sale, items };
}

async function markSalePaid(id: string) {
  db.transaction((tx) => {
    const sale = tx.select().from(sales).where(eq(sales.id, id)).get();
    if (!sale) throw httpError(404, 'Transaksi tidak ditemukan');
    if (sale.status !== 'PENDING') throw httpError(409, `Transaksi sudah ${sale.status}`);

    const items = tx.select({
      commodityId: saleItems.commodityId,
      quantity: saleItems.quantity
    }).from(saleItems).where(eq(saleItems.saleId, id)).orderBy(asc(saleItems.commodityId)).all();
    for (const item of items) {
      const stock = tx.select().from(retailStocks).where(and(
        eq(retailStocks.retailId, sale.retailId),
        eq(retailStocks.commodityId, item.commodityId)
      )).get();
      if (!stock) throw httpError(409, `Stok barang ${item.commodityId} tidak ditemukan`);
      if (stock.reserved < item.quantity || stock.quantity < item.quantity) {
        throw httpError(409, 'Stok/reservasi tidak mencukupi');
      }
      tx.update(retailStocks).set({
        quantity: sql`${retailStocks.quantity} - ${item.quantity}`,
        reserved: sql`${retailStocks.reserved} - ${item.quantity}`,
        updatedAt: sql`CURRENT_TIMESTAMP`
      }).where(eq(retailStocks.id, stock.id)).run();
      tx.insert(stockAuditLogs).values({
        id: randomUUID(), retailId: sale.retailId, commodityId: item.commodityId,
        action: 'SALE_PAID', referenceType: 'SALE', referenceId: id,
        quantityChange: -item.quantity, reservedChange: -item.quantity,
        beforeQuantity: stock.quantity, beforeReserved: stock.reserved,
        afterQuantity: stock.quantity - item.quantity, afterReserved: stock.reserved - item.quantity,
        actor: sale.cashierName
      }).run();
    }
    tx.update(sales).set({
      status: 'COMPLETED',
      completedAt: sql`CURRENT_TIMESTAMP`
    }).where(eq(sales.id, id)).run();
  });
  return getSaleById(id);
}

async function cancelSale(id: string) {
  db.transaction((tx) => {
    const sale = tx.select().from(sales).where(eq(sales.id, id)).get();
    if (!sale) throw httpError(404, 'Transaksi tidak ditemukan');
    if (sale.status === 'CANCELLED') throw httpError(409, 'Transaksi sudah dibatalkan');
    if (!['PENDING', 'COMPLETED'].includes(sale.status)) {
      throw httpError(409, `Transaksi tidak dapat dibatalkan dari status ${sale.status}`);
    }

    const items = tx.select({
      commodityId: saleItems.commodityId,
      quantity: saleItems.quantity
    }).from(saleItems).where(eq(saleItems.saleId, id)).orderBy(asc(saleItems.commodityId)).all();
    for (const item of items) {
      const stock = tx.select().from(retailStocks).where(and(
        eq(retailStocks.retailId, sale.retailId),
        eq(retailStocks.commodityId, item.commodityId)
      )).get();
      if (!stock) throw httpError(409, `Stok barang ${item.commodityId} tidak ditemukan`);
      tx.update(retailStocks).set(sale.status === 'PENDING'
        ? {
          reserved: sql`MAX(${retailStocks.reserved} - ${item.quantity}, 0)`,
          updatedAt: sql`CURRENT_TIMESTAMP`
        }
        : {
          quantity: sql`${retailStocks.quantity} + ${item.quantity}`,
          updatedAt: sql`CURRENT_TIMESTAMP`
        }).where(eq(retailStocks.id, stock.id)).run();
      tx.insert(stockAuditLogs).values(sale.status === 'PENDING' ? {
        id: randomUUID(), retailId: sale.retailId, commodityId: item.commodityId,
        action: 'SALE_CANCELLED', referenceType: 'SALE', referenceId: id,
        quantityChange: 0, reservedChange: -item.quantity,
        beforeQuantity: stock.quantity, beforeReserved: stock.reserved,
        afterQuantity: stock.quantity, afterReserved: Math.max(0, stock.reserved - item.quantity)
      } : {
        id: randomUUID(), retailId: sale.retailId, commodityId: item.commodityId,
        action: 'SALE_CANCELLED', referenceType: 'SALE', referenceId: id,
        quantityChange: item.quantity, reservedChange: 0,
        beforeQuantity: stock.quantity, beforeReserved: stock.reserved,
        afterQuantity: stock.quantity + item.quantity, afterReserved: stock.reserved
      }).run();
    }
    tx.update(sales).set({ status: 'CANCELLED' }).where(eq(sales.id, id)).run();
  });
  return getSaleById(id);
}

export { createSale, listSales, getSaleById, markSalePaid, cancelSale };
