import { Database, type SQLQueryBindings } from 'bun:sqlite';
import fs from 'fs';
import path from 'path';

const configuredDatabasePath = process.env.DB_PATH || 'database/retail.sqlite';
const databaseFile = configuredDatabasePath === ':memory:'
  ? ':memory:'
  : path.resolve(__dirname, '..', configuredDatabasePath);

if (databaseFile !== ':memory:') {
  fs.mkdirSync(path.dirname(databaseFile), { recursive: true });
}
const database = new Database(databaseFile, { create: true });
database.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');

function bind(value: unknown): SQLQueryBindings {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString().slice(0, 19).replace('T', ' ');
  return value as SQLQueryBindings;
}

function run<T>(sql: string, params: unknown[] = []): [T, unknown] {
  // Row locks are unnecessary: transactions are serialized below.
  const normalizedSql = sql.replace(/\s+FOR\s+UPDATE\b/gi, '');
  const statement = database.prepare(normalizedSql);
  const values = params.map(bind);

  if (statement.columnNames.length > 0) {
    const rows = statement.all(...values) as T;
    return [rows, undefined];
  }

  const result = statement.run(...values);
  return [{ changes: result.changes, lastInsertRowid: result.lastInsertRowid } as T, undefined];
}

// One shared handle, so only one transaction may be open at a time and plain
// queries wait for it to finish.
let idle: Promise<void> = Promise.resolve();

export class SQLiteConnection {
  private unlock: (() => void) | null = null;

  async beginTransaction(): Promise<void> {
    const previous = idle;
    let done!: () => void;
    idle = new Promise<void>((resolve) => {
      done = resolve;
    });
    await previous;
    this.unlock = done;
    database.exec('BEGIN IMMEDIATE');
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<[T, unknown]> {
    return run<T>(sql, params);
  }

  private finish(statement: 'COMMIT' | 'ROLLBACK'): void {
    if (!this.unlock) return;
    try {
      database.exec(statement);
    } finally {
      this.unlock();
      this.unlock = null;
    }
  }

  async commit(): Promise<void> {
    this.finish('COMMIT');
  }

  async rollback(): Promise<void> {
    this.finish('ROLLBACK');
  }

  release(): void {
    this.finish('ROLLBACK');
  }
}

class SQLitePool {
  async query<T>(sql: string, params: unknown[] = []): Promise<[T, unknown]> {
    await idle;
    return run<T>(sql, params);
  }

  async getConnection(): Promise<SQLiteConnection> {
    return new SQLiteConnection();
  }
}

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
export default new SQLitePool();
