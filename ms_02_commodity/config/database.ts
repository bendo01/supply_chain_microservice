// SQLite (node:sqlite) behind the subset of the node-postgres
// Pool API that the services use: query(), connect() and transactions.
import path from "path";
import { DatabaseSync } from "node:sqlite";
import dotenv from "dotenv";

dotenv.config({ quiet: true });

export interface QueryResult<T = Record<string, any>> {
    rows: T[];
    rowCount: number;
}

export interface DbClient {
    query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
    release(): void;
}

const file = path.resolve(__dirname, "..", process.env.DB_PATH || "database/commodity.sqlite");
const sqlite = new DatabaseSync(file);
sqlite.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
// Timestamps are stored as ISO 8601 UTC so that JavaScript parses them correctly.
sqlite.function("NOW", () => new Date().toISOString());

function bind(value: unknown): any {
    if (value === undefined) return null;
    if (typeof value === "boolean") return value ? 1 : 0;
    if (Array.isArray(value)) return JSON.stringify(value);
    if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
    return value;
}

function run<T = Record<string, any>>(sql: string, params: unknown[] = []): QueryResult<T> {
    const values: Record<string, any> = {};
    // Rows need no explicit lock: transactions are serialized below.
    const text = sql
        .replace(/\s+FOR UPDATE\b/gi, "")
        .replace(/\$(\d+)/g, (_, n) => {
            values[`p${n}`] = bind(params[Number(n) - 1]);
            return `:p${n}`;
        });

    try {
        const statement = sqlite.prepare(text);
        const hasNamedParams = Object.keys(values).length > 0;
        if (statement.columns().length) {
            const rows = (hasNamedParams
                ? statement.all(values)
                : statement.all()) as Record<string, any>[];
            return { rows: rows.map((row) => ({ ...row })) as T[], rowCount: rows.length };
        }
        const result = hasNamedParams ? statement.run(values) : statement.run();
        return { rows: [], rowCount: Number(result.changes) };
    } catch (error: any) {
        // Report constraint failures with the PostgreSQL codes the controllers check.
        if (/UNIQUE constraint failed/.test(error?.message || "")) error.code = "23505";
        if (/FOREIGN KEY constraint failed/.test(error?.message || "")) error.code = "23503";
        throw error;
    }
}

// One shared handle, so only one transaction may be open at a time and plain
// queries wait for it to finish.
let idle: Promise<void> = Promise.resolve();

export async function query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
    await idle;
    return run<T>(sql, params);
}

export async function connect(): Promise<DbClient> {
    let unlock: (() => void) | null = null;
    const finish = (statement: string) => {
        if (!unlock) return;
        try {
            sqlite.exec(statement);
        } finally {
            unlock();
            unlock = null;
        }
    };

    return {
        async query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
            if (/^\s*BEGIN\b/i.test(sql)) {
                const previous = idle;
                let done!: () => void;
                idle = new Promise<void>((resolve) => {
                    done = resolve;
                });
                await previous;
                unlock = done;
                sqlite.exec("BEGIN IMMEDIATE");
            } else if (/^\s*(COMMIT|ROLLBACK)\b/i.test(sql)) {
                finish(sql);
            } else {
                return run<T>(sql, params);
            }
            return { rows: [], rowCount: 0 };
        },
        release() {
            finish("ROLLBACK");
        }
    };
}

export const raw = sqlite;

const db = { query, connect, raw: sqlite };
export default db;
