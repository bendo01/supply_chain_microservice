import { randomUUID } from 'crypto';
import { asc, eq, sql } from 'drizzle-orm';
import db from '../config/db';
import { retails } from '../database/schema';
import { httpError } from './stockService';

const retailFields = {
  id: retails.id,
  code: retails.code,
  name: retails.name,
  address: retails.address,
  is_active: retails.isActive,
  created_at: retails.createdAt,
  updated_at: retails.updatedAt
};

interface RetailInput {
  code?: string;
  name?: string;
  address?: string | null;
  isActive?: boolean;
}

async function listRetails() {
  return db.select(retailFields).from(retails).orderBy(asc(retails.name)).all();
}

async function getRetail(id: string) {
  return db.select(retailFields).from(retails).where(eq(retails.id, id)).get() || null;
}

async function createRetail({ code, name, address, isActive = true }: RetailInput) {
  if (!code || !name) throw httpError(400, 'code dan name wajib diisi');
  const id = randomUUID();
  db.insert(retails).values({
    id,
    code: String(code).trim(),
    name: String(name).trim(),
    address: address || null,
    isActive: isActive ? 1 : 0
  }).run();
  return getRetail(id);
}

async function updateRetail(id: string, payload: RetailInput) {
  const existing = await getRetail(id);
  if (!existing) return null;
  const code = payload.code != null ? String(payload.code).trim() : existing.code;
  const name = payload.name != null ? String(payload.name).trim() : existing.name;
  const address = payload.address !== undefined ? payload.address : existing.address;
  const isActive = payload.isActive !== undefined ? (payload.isActive ? 1 : 0) : existing.is_active;
  if (!code || !name) throw httpError(400, 'code dan name wajib diisi');
  db.update(retails).set({
    code,
    name,
    address,
    isActive,
    updatedAt: sql`CURRENT_TIMESTAMP`
  }).where(eq(retails.id, id)).run();
  return getRetail(id);
}

async function deleteRetail(id: string) {
  const existing = await getRetail(id);
  if (!existing) return false;
  db.update(retails)
    .set({ isActive: 0, updatedAt: sql`CURRENT_TIMESTAMP` })
    .where(eq(retails.id, id))
    .run();
  return true;
}

export { listRetails, getRetail, createRetail, updateRetail, deleteRetail };
