import { randomUUID } from 'crypto';
import { asc, eq, ne, sql } from 'drizzle-orm';
import db from '../config/db';
import { commodities } from '../database/schema';
import { httpError } from './stockService';

interface CommodityInput {
  sku?: unknown;
  name?: unknown;
  unit?: unknown;
  selling_price?: unknown;
  cost_price?: unknown;
}

const MAX_PRICE = 999999999999.99;

function normalizeCommodity(payload: CommodityInput = {}) {
  const sku = String(payload.sku || '').trim();
  const name = String(payload.name || '').trim();
  const unit = String(payload.unit || '').trim();

  if (!sku || !name || !unit) {
    throw httpError(400, 'SKU, nama produk, dan satuan wajib diisi');
  }
  if (sku.length > 50 || name.length > 150 || unit.length > 30) {
    throw httpError(400, 'SKU, nama produk, atau satuan melebihi batas panjang');
  }

  const sellingPrice = parsePrice(payload.selling_price, 'Harga jual');
  const costPrice = parsePrice(payload.cost_price, 'Harga modal');
  return { sku, name, unit, sellingPrice, costPrice };
}

function parsePrice(value: unknown, label: string) {
  if (value == null || String(value).trim() === '') {
    throw httpError(400, `${label} wajib diisi`);
  }

  const price = Number(value);
  if (!Number.isFinite(price) || price < 0 || price > MAX_PRICE ||
      Math.abs(price * 100 - Math.round(price * 100)) > 1e-8) {
    throw httpError(400, `${label} harus angka >= 0 dengan maksimal 2 angka desimal`);
  }
  return price;
}

async function listCommodities() {
  return db.select({
    id: commodities.id,
    sku: commodities.sku,
    name: commodities.name,
    unit: commodities.unit,
    selling_price: commodities.sellingPrice,
    cost_price: commodities.costPrice,
    is_active: commodities.isActive
  }).from(commodities).orderBy(asc(commodities.name)).all();
}

async function getCommodity(id: string) {
  return db.select({
    id: commodities.id,
    sku: commodities.sku,
    name: commodities.name,
    unit: commodities.unit,
    selling_price: commodities.sellingPrice,
    cost_price: commodities.costPrice,
    is_active: commodities.isActive
  }).from(commodities).where(eq(commodities.id, id)).get() || null;
}

async function ensureSkuAvailable(sku: string, id?: string) {
  const conditions = id
    ? [eq(commodities.sku, sku), ne(commodities.id, id)]
    : [eq(commodities.sku, sku)];
  const existing = db.select({ id: commodities.id })
    .from(commodities)
    .where(sql.join(conditions, sql` AND `))
    .get();
  if (existing) throw httpError(409, 'SKU sudah digunakan produk lain');
}

function rethrowDuplicateSku(err: unknown): never {
  if (typeof err === 'object' && err !== null && 'code' in err &&
      (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY')) {
    throw httpError(409, 'SKU sudah digunakan produk lain');
  }
  throw err;
}

async function createCommodity(payload: CommodityInput) {
  const commodity = normalizeCommodity(payload);
  await ensureSkuAvailable(commodity.sku);
  const id = randomUUID();

  try {
    db.insert(commodities).values({
      id,
      sku: commodity.sku,
      name: commodity.name,
      unit: commodity.unit,
      sellingPrice: commodity.sellingPrice,
      costPrice: commodity.costPrice,
      isActive: 1
    }).run();
  } catch (err) {
    rethrowDuplicateSku(err);
  }
  return getCommodity(id);
}

async function updateCommodity(id: string, payload: CommodityInput) {
  const existing = await getCommodity(id);
  if (!existing) return null;

  const commodity = normalizeCommodity(payload);
  await ensureSkuAvailable(commodity.sku, id);

  try {
    db.update(commodities).set({
      sku: commodity.sku,
      name: commodity.name,
      unit: commodity.unit,
      sellingPrice: commodity.sellingPrice,
      costPrice: commodity.costPrice,
      updatedAt: sql`CURRENT_TIMESTAMP`
    }).where(eq(commodities.id, id)).run();
  } catch (err) {
    rethrowDuplicateSku(err);
  }
  return getCommodity(id);
}

export { listCommodities, createCommodity, updateCommodity };
