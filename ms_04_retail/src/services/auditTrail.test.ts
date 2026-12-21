import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

const previousDbPath = process.env.DB_PATH;

const retailId = '10000000-0000-4000-8000-000000000001';
const coffeeId = '50000000-0000-4000-8000-000000000001';

let restockService: typeof import('./restockService');
let stockService: typeof import('./stockService');
let database: typeof import('../config/db');

beforeAll(async () => {
  process.env.DB_PATH = ':memory:';
  [restockService, stockService, database] = await Promise.all([
    import('./restockService'),
    import('./stockService'),
    import('../config/db')
  ]);
});

beforeEach(() => {
  database.raw.exec('DELETE FROM stock_audit_logs');
  database.raw.exec('DELETE FROM restock_request_items');
  database.raw.exec('DELETE FROM restock_requests');
  database.raw
    .prepare('UPDATE retail_stocks SET quantity = 10, reserved = 0 WHERE retail_id = ? AND commodity_id = ?')
    .run(retailId, coffeeId);
});

afterAll(async () => {
  database.raw.close();
  if (previousDbPath === undefined) {
    delete process.env.DB_PATH;
  } else {
    process.env.DB_PATH = previousDbPath;
  }
});

describe('audit trail stok', () => {
  test('penerimaan restock mencatat penambahan stok', async () => {
    const request = await restockService.createRestockRequest({
      retail_id: retailId,
      requested_by: 'Manager A',
      items: [{ commodity_id: coffeeId, quantity: 6 }]
    });

    if (!request) throw new Error('Permintaan restock tidak dibuat');
    await restockService.updateRestockStatus(request.id, { status: 'APPROVED' });
    await restockService.updateRestockStatus(request.id, { status: 'SHIPPED' });
    await restockService.updateRestockStatus(request.id, { status: 'RECEIVED' });

    const log = database.raw.prepare(`
      SELECT action, reference_type, reference_id,
             quantity_change, before_quantity, after_quantity
      FROM stock_audit_logs
      WHERE reference_type = 'RESTOCK' AND reference_id = ?
    `).get(request.id) as {
      action: string;
      reference_type: string;
      reference_id: string;
      quantity_change: number;
      before_quantity: number;
      after_quantity: number;
    };

    expect(log.action).toBe('RESTOCK_RECEIVED');
    expect(log.reference_type).toBe('RESTOCK');
    expect(log.reference_id).toBe(request.id);
    expect(log.quantity_change).toBe(6);
    expect(log.before_quantity).toBe(10);
    expect(log.after_quantity).toBe(16);
  });

  test('koreksi stok manual mencatat selisih lama dan baru', async () => {
    await stockService.upsertStock({
      retailId,
      commodityId: coffeeId,
      quantity: 25,
      minStock: 5
    });

    const log = database.raw.prepare(`
      SELECT action, reference_type, quantity_change,
             before_quantity, after_quantity
      FROM stock_audit_logs
      WHERE commodity_id = ? AND retail_id = ?
      ORDER BY created_at DESC
      LIMIT 1
    `).get(coffeeId, retailId) as {
      action: string;
      reference_type: string;
      quantity_change: number;
      before_quantity: number;
      after_quantity: number;
    };

    expect(log.action).toBe('STOCK_ADJUSTED');
    expect(log.reference_type).toBe('STOCK');
    expect(log.quantity_change).toBe(15);
    expect(log.before_quantity).toBe(10);
    expect(log.after_quantity).toBe(25);
  });
});
