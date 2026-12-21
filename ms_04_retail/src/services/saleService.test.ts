import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

const previousDbPath = process.env.DB_PATH;

const retailId = '10000000-0000-4000-8000-000000000001';
const coffeeId = '50000000-0000-4000-8000-000000000001';
const breadId = '50000000-0000-4000-8000-000000000002';

let saleService: typeof import('./saleService');
let database: typeof import('../config/db');

beforeAll(async () => {
  process.env.DB_PATH = ':memory:';
  [saleService, database] = await Promise.all([
    import('./saleService'),
    import('../config/db')
  ]);
});

beforeEach(() => {
  database.raw.exec('DELETE FROM stock_audit_logs');
  database.raw.exec('DELETE FROM sales');
  database.raw
    .prepare(
      'UPDATE retail_stocks SET quantity = 10, reserved = 0 WHERE retail_id = ? AND commodity_id IN (?, ?)'
    )
    .run(retailId, coffeeId, breadId);
});

afterAll(async () => {
  database.raw.close();
  if (previousDbPath === undefined) {
    delete process.env.DB_PATH;
  } else {
    process.env.DB_PATH = previousDbPath;
  }
});

function getStockQuantity(commodityId: string): number {
  const row = database.raw
    .prepare('SELECT quantity FROM retail_stocks WHERE retail_id = ? AND commodity_id = ?')
    .get(retailId, commodityId) as { quantity: number };
  return row.quantity;
}

describe('alur penjualan', () => {
  test('penjualan berhasil mengurangi stok sesuai jumlah item', async () => {
    const result = await saleService.createSale({
      retail_id: retailId,
      items: [{ commodity_id: coffeeId, quantity: 3 }]
    });

    expect(getStockQuantity(coffeeId)).toBe(7);
    expect(Number(result.sale.total)).toBe(45000);
    expect(result.sale.status).toBe('COMPLETED');
  });

  test('transaksi gagal karena stok kurang tidak mengubah stok item lain', async () => {
    database.raw
      .prepare('UPDATE retail_stocks SET quantity = 1 WHERE retail_id = ? AND commodity_id = ?')
      .run(retailId, breadId);

    await expect(
      saleService.createSale({
        retail_id: retailId,
        items: [
          { commodity_id: coffeeId, quantity: 2 },
          { commodity_id: breadId, quantity: 2 }
        ]
      })
    ).rejects.toMatchObject({ status: 409 });

    expect(getStockQuantity(coffeeId)).toBe(10);
    expect(getStockQuantity(breadId)).toBe(1);
    const sales = database.raw.prepare('SELECT COUNT(*) AS count FROM sales').get() as { count: number };
    expect(sales.count).toBe(0);
  });

  test('pembatalan penjualan mengembalikan stok yang telah dipotong', async () => {
    const { sale } = await saleService.createSale({
      retail_id: retailId,
      items: [{ commodity_id: coffeeId, quantity: 4 }]
    });

    await saleService.cancelSale(sale.id);

    expect(getStockQuantity(coffeeId)).toBe(10);
    const cancelledSale = await saleService.getSaleById(sale.id);
    expect(cancelledSale?.status).toBe('CANCELLED');
  });

  test('penjualan completed mencatat perubahan quantity pada audit trail', async () => {
    const { sale } = await saleService.createSale({
      retail_id: retailId,
      cashier_name: 'Budi',
      items: [{ commodity_id: coffeeId, quantity: 3 }]
    });

    const log = database.raw.prepare(`
      SELECT * FROM stock_audit_logs
      WHERE reference_type = 'SALE' AND reference_id = ?
    `).get(sale.id) as {
      action: string;
      quantity_change: number;
      reserved_change: number;
      before_quantity: number;
      after_quantity: number;
      actor: string;
    };

    expect(log.action).toBe('SALE_COMPLETED');
    expect(log.quantity_change).toBe(-3);
    expect(log.reserved_change).toBe(0);
    expect(log.before_quantity).toBe(10);
    expect(log.after_quantity).toBe(7);
    expect(log.actor).toBe('Budi');
  });

  test('penjualan pending mencatat reservasi lalu pembayaran mencatat pengurangan stok', async () => {
    const { sale } = await saleService.createSale({
      retail_id: retailId,
      status: 'PENDING',
      items: [{ commodity_id: coffeeId, quantity: 2 }]
    });

    await saleService.markSalePaid(sale.id);

    const logs = database.raw.prepare(`
      SELECT action, quantity_change, reserved_change,
             before_quantity, after_quantity,
             before_reserved, after_reserved
      FROM stock_audit_logs
      WHERE reference_type = 'SALE' AND reference_id = ?
      ORDER BY created_at
    `).all(sale.id) as Array<{
      action: string;
      quantity_change: number;
      reserved_change: number;
      before_quantity: number;
      after_quantity: number;
      before_reserved: number;
      after_reserved: number;
    }>;

    expect(logs).toHaveLength(2);
    expect(logs[0].action).toBe('SALE_RESERVED');
    expect(logs[0].reserved_change).toBe(2);
    expect(logs[1].action).toBe('SALE_PAID');
    expect(logs[1].quantity_change).toBe(-2);
    expect(logs[1].reserved_change).toBe(-2);
  });

  test('pembatalan completed mencatat pengembalian stok', async () => {
    const { sale } = await saleService.createSale({
      retail_id: retailId,
      items: [{ commodity_id: breadId, quantity: 4 }]
    });

    await saleService.cancelSale(sale.id);

    const log = database.raw.prepare(`
      SELECT action, quantity_change, before_quantity, after_quantity
      FROM stock_audit_logs
      WHERE reference_type = 'SALE' AND reference_id = ?
        AND action = 'SALE_CANCELLED'
    `).get(sale.id) as {
      action: string;
      quantity_change: number;
      before_quantity: number;
      after_quantity: number;
    };

    expect(log.action).toBe('SALE_CANCELLED');
    expect(log.quantity_change).toBe(4);
    expect(log.before_quantity).toBe(6);
    expect(log.after_quantity).toBe(10);
  });

  test('transaksi gagal tidak membuat audit log', async () => {
    database.raw
      .prepare('UPDATE retail_stocks SET quantity = 1 WHERE retail_id = ? AND commodity_id = ?')
      .run(retailId, breadId);

    await expect(
      saleService.createSale({
        retail_id: retailId,
        items: [
          { commodity_id: coffeeId, quantity: 2 },
          { commodity_id: breadId, quantity: 2 }
        ]
      })
    ).rejects.toMatchObject({ status: 409 });

    const row = database.raw
      .prepare('SELECT COUNT(*) AS count FROM stock_audit_logs')
      .get() as { count: number };

    expect(row.count).toBe(0);
  });
});
