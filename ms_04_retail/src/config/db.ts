import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import fs from 'fs';
import path from 'path';
import * as schema from '../database/schema';

const databaseFile = path.resolve(
  __dirname,
  '..',
  process.env.DB_PATH || 'database/retail.sqlite'
);

fs.mkdirSync(path.dirname(databaseFile), { recursive: true });
const database = new Database(databaseFile, { create: true });
database.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');

export function initializeDatabase(): void {
  const table = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'retails'")
    .get() as { name?: string } | null;

  if (table) return;

  const dbDir = path.resolve(__dirname, '../database');
  database.exec(fs.readFileSync(path.join(dbDir, 'schema.sqlite.sql'), 'utf8'));
  database.exec(fs.readFileSync(path.join(dbDir, 'seed.sqlite.sql'), 'utf8'));
}

initializeDatabase();

export const raw = database;
const db = drizzle(database, { schema });
export default db;
