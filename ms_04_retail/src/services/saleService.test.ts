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
});
