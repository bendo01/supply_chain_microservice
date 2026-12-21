import { randomUUID } from 'crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import db from '../config/db';
import {
  commodities,
  retailStocks,
  retails,
  restockRequestItems,
  restockRequests
} from '../database/schema';
import { httpError } from './stockService';
import { stockAuditLogs } from '../database/schema';

interface RestockItemInput {
  commodity_id?: string;
  commodityId?: string;
  quantity?: number | string;
  qty?: number | string;
}

interface RestockPayload {
  retail_id?: string;
  retailId?: string;
  requested_by?: string;
  requestedBy?: string;
  note?: string | null;
  items?: RestockItemInput[];
}

function normalizeItems(items: RestockItemInput[] | undefined) {
  if (!Array.isArray(items) || !items.length) throw httpError(400, 'items restock wajib diisi');
  const map = new Map<string, number>();
  for (const item of items) {
    const commodityId = item.commodity_id || item.commodityId;
    const quantity = Number(item.quantity ?? item.qty);
    if (!commodityId || !Number.isInteger(quantity) || quantity <= 0) {
      throw httpError(400, 'Item restock tidak valid');
    }
    map.set(commodityId, (map.get(commodityId) || 0) + quantity);
  }
  return [...map.entries()].map(([commodity_id, quantity]) => ({ commodity_id, quantity }));
}

async function createRestockRequest(payload: RestockPayload) {
  const retailId = payload.retail_id || payload.retailId;
  const requestedBy = payload.requested_by || payload.requestedBy || 'Manager';
  const note = payload.note || null;
  if (!retailId) throw httpError(400, 'retail_id wajib diisi');
  const items = normalizeItems(payload.items);

  const requestId = db.transaction((tx) => {
    const retail = tx.select({ id: retails.id })
      .from(retails)
      .where(and(eq(retails.id, retailId), eq(retails.isActive, 1)))
      .get();
    if (!retail) throw httpError(404, 'Retail tidak ditemukan atau tidak aktif');

    const commodityIds = items.map((item) => item.commodity_id);
    const foundCommodities = tx.select({ id: commodities.id })
      .from(commodities)
      .where(inArray(commodities.id, commodityIds))
      .all();
    if (foundCommodities.length !== commodityIds.length) throw httpError(404, 'Ada barang yang tidak ditemukan');

    const id = randomUUID();
    tx.insert(restockRequests).values({
      id,
      retailId,
      requestedBy,
      status: 'REQUESTED',
      note
    }).run();
    for (const item of items) {
      tx.insert(restockRequestItems).values({
        id: randomUUID(),
        restockRequestId: id,
        commodityId: item.commodity_id,
        quantity: item.quantity,
        receivedQuantity: 0
      }).run();
    }
    return id;
  });
  return getRestockRequest(requestId);
}

async function listRestockRequests({ retailId, status }: { retailId?: string; status?: string } = {}) {
  const conditions = [];
  if (retailId) conditions.push(eq(restockRequests.retailId, retailId));
  if (status) conditions.push(eq(restockRequests.status, String(status).toUpperCase()));

  return db.select({
    id: restockRequests.id,
    retail_id: restockRequests.retailId,
    requested_by: restockRequests.requestedBy,
    status: restockRequests.status,
    note: restockRequests.note,
    created_at: restockRequests.createdAt,
    updated_at: restockRequests.updatedAt,
    received_at: restockRequests.receivedAt,
    retail_name: retails.name,
    item_count: sql<number>`(
      SELECT COUNT(*) FROM restock_request_items ri
      WHERE ri.restock_request_id = ${restockRequests.id}
    )`,
    total_quantity: sql<number>`(
      SELECT COALESCE(SUM(ri.quantity), 0) FROM restock_request_items ri
      WHERE ri.restock_request_id = ${restockRequests.id}
    )`
  }).from(restockRequests)
    .innerJoin(retails, eq(restockRequests.retailId, retails.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(restockRequests.createdAt))
    .all();
}

async function getRestockRequest(id: string) {
  const request = db.select({
    id: restockRequests.id,
    retail_id: restockRequests.retailId,
    requested_by: restockRequests.requestedBy,
    status: restockRequests.status,
    note: restockRequests.note,
    created_at: restockRequests.createdAt,
    updated_at: restockRequests.updatedAt,
    received_at: restockRequests.receivedAt,
    retail_name: retails.name,
    retail_code: retails.code
  }).from(restockRequests)
    .innerJoin(retails, eq(restockRequests.retailId, retails.id))
    .where(eq(restockRequests.id, id))
    .get();
  if (!request) return null;

  const items = db.select({
    id: restockRequestItems.id,
    commodity_id: restockRequestItems.commodityId,
    sku: commodities.sku,
    name: commodities.name,
    unit: commodities.unit,
    quantity: restockRequestItems.quantity,
    received_quantity: restockRequestItems.receivedQuantity
  }).from(restockRequestItems)
    .innerJoin(commodities, eq(restockRequestItems.commodityId, commodities.id))
    .where(eq(restockRequestItems.restockRequestId, id))
    .orderBy(asc(commodities.name))
    .all();
  return { ...request, items };
}

const allowedTransitions: Record<string, string[]> = {
  REQUESTED: ['APPROVED', 'CANCELLED'],
  APPROVED: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['RECEIVED', 'CANCELLED'],
  RECEIVED: [],
  CANCELLED: []
};

async function updateRestockStatus(id: string, { status, note }: { status?: string; note?: string }) {
  const next = String(status || '').toUpperCase();
  if (!['REQUESTED', 'APPROVED', 'SHIPPED', 'RECEIVED', 'CANCELLED'].includes(next)) {
    throw httpError(400, 'Status restock tidak valid');
  }

  db.transaction((tx) => {
    const request = tx.select().from(restockRequests)
      .where(eq(restockRequests.id, id))
      .get();
    if (!request) throw httpError(404, 'Permintaan restock tidak ditemukan');
    if (request.status === next) return;
    if (!(allowedTransitions[request.status] || []).includes(next)) {
      throw httpError(409, `Transisi status dari ${request.status} ke ${next} tidak diizinkan`);
    }

    if (next === 'RECEIVED') {
      const items = tx.select({
        commodityId: restockRequestItems.commodityId,
        quantity: restockRequestItems.quantity
      }).from(restockRequestItems)
        .where(eq(restockRequestItems.restockRequestId, id))
        .all();
      for (const item of items) {
        const stock = tx.select().from(retailStocks).where(and(
          eq(retailStocks.retailId, request.retailId),
          eq(retailStocks.commodityId, item.commodityId)
        )).get();
        if (stock) {
          tx.update(retailStocks).set({
            quantity: sql`${retailStocks.quantity} + ${item.quantity}`,
            updatedAt: sql`CURRENT_TIMESTAMP`
          }).where(eq(retailStocks.id, stock.id)).run();
          tx.insert(stockAuditLogs).values({
            id: randomUUID(), retailId: request.retailId, commodityId: item.commodityId,
            action: 'RESTOCK_RECEIVED', referenceType: 'RESTOCK', referenceId: id,
            quantityChange: item.quantity, reservedChange: 0,
            beforeQuantity: stock.quantity, beforeReserved: stock.reserved,
            afterQuantity: stock.quantity + item.quantity, afterReserved: stock.reserved
          }).run();
        } else {
          tx.insert(retailStocks).values({
            id: randomUUID(),
            retailId: request.retailId,
            commodityId: item.commodityId,
            quantity: item.quantity,
            reserved: 0,
            minStock: 5
          }).run();
          tx.insert(stockAuditLogs).values({
            id: randomUUID(), retailId: request.retailId, commodityId: item.commodityId,
            action: 'RESTOCK_RECEIVED', referenceType: 'RESTOCK', referenceId: id,
            quantityChange: item.quantity, reservedChange: 0,
            beforeQuantity: 0, beforeReserved: 0,
            afterQuantity: item.quantity, afterReserved: 0
          }).run();
        }
        tx.update(restockRequestItems).set({
          receivedQuantity: item.quantity
        }).where(and(
          eq(restockRequestItems.restockRequestId, id),
          eq(restockRequestItems.commodityId, item.commodityId)
        )).run();
      }
      tx.update(restockRequests).set({
        status: next,
        ...(note ? { note } : {}),
        receivedAt: sql`CURRENT_TIMESTAMP`,
        updatedAt: sql`CURRENT_TIMESTAMP`
      }).where(eq(restockRequests.id, id)).run();
      return;
    }

    tx.update(restockRequests).set({
      status: next,
      ...(note ? { note } : {}),
      updatedAt: sql`CURRENT_TIMESTAMP`
    }).where(eq(restockRequests.id, id)).run();
  });
  return getRestockRequest(id);
}

export { createRestockRequest, listRestockRequests, getRestockRequest, updateRestockStatus };
