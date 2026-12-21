import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import * as retailService from '../services/retailService';
import * as commodityService from '../services/commodityService';
import * as saleService from '../services/saleService';
import * as restockService from '../services/restockService';
import * as dashboardService from '../services/dashboardService';
import { listStocks, upsertStock } from '../services/stockService';
import { restockSchema, restockStatusSchema, saleSchema, stockSchema } from '../validation/schemas';

const router = express.Router();

const asyncHandler = (
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
): RequestHandler => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

function queryString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character] || character);
}

function parseBody<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { flatten: () => unknown } } }, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw Object.assign(new Error('Data request tidak valid'), {
      status: 400,
      details: result.error.flatten()
    });
  }
  return result.data;
}

function formatReceiptCurrency(value: unknown): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 2
  }).format(Number(value));
}

// Retails
router.get('/retails', asyncHandler(async (req, res) => {
  res.json({ data: await retailService.listRetails() });
}));
router.get('/retails/:id', asyncHandler(async (req, res) => {
  const data = await retailService.getRetail(req.params.id);
  if (!data) return res.status(404).json({ message: 'Retail tidak ditemukan' });
  res.json({ data });
}));
router.post('/retails', asyncHandler(async (req, res) => {
  const data = await retailService.createRetail(req.body || {});
  res.status(201).json({ message: 'Retail berhasil dibuat', data });
}));
router.put('/retails/:id', asyncHandler(async (req, res) => {
  const data = await retailService.updateRetail(req.params.id, req.body || {});
  if (!data) return res.status(404).json({ message: 'Retail tidak ditemukan' });
  res.json({ message: 'Retail berhasil diperbarui', data });
}));
router.delete('/retails/:id', asyncHandler(async (req, res) => {
  const ok = await retailService.deleteRetail(req.params.id);
  if (!ok) return res.status(404).json({ message: 'Retail tidak ditemukan' });
  res.json({ message: 'Retail dinonaktifkan' });
}));

// Commodities (master barang lokal retail service untuk POS/stok)
router.get('/commodities', asyncHandler(async (req, res) => {
  res.json({ data: await commodityService.listCommodities() });
}));
router.post('/commodities', asyncHandler(async (req, res) => {
  const data = await commodityService.createCommodity(req.body || {});
  res.status(201).json({ message: 'Produk berhasil ditambahkan', data });
}));
router.put('/commodities/:id', asyncHandler(async (req, res) => {
  const data = await commodityService.updateCommodity(req.params.id, req.body || {});
  if (!data) return res.status(404).json({ message: 'Produk tidak ditemukan' });
  res.json({ message: 'Produk berhasil diperbarui', data });
}));

// Stocks
router.get('/stocks', asyncHandler(async (req, res) => {
  const data = await listStocks({
    retailId: queryString(req.query.retail_id || req.query.retailId)
  });
  res.json({ data });
}));
router.post('/stocks', asyncHandler(async (req, res) => {
  const body = parseBody(stockSchema, req.body || {});
  const data = await upsertStock({
    retailId: body.retail_id || body.retailId,
    commodityId: body.commodity_id || body.commodityId,
    quantity: body.quantity,
    minStock: body.min_stock ?? body.minStock
  });
  res.status(201).json({ message: 'Stok berhasil disimpan', data });
}));

// Sales / POS
router.post('/sales', asyncHandler(async (req, res) => {
  const body = parseBody(saleSchema, req.body || {});
  const result = await saleService.createSale(body);
  res.status(201).json({
    message: 'Transaksi berhasil diproses',
    data: result.sale,
    warnings: result.warnings
  });
}));
router.get('/sales', asyncHandler(async (req, res) => {
  const data = await saleService.listSales({
    retailId: queryString(req.query.retail_id || req.query.retailId),
    status: queryString(req.query.status),
    from: queryString(req.query.from),
    to: queryString(req.query.to),
    limit: queryString(req.query.limit)
  });
  res.json({ data });
}));
router.get('/sales/:id', asyncHandler(async (req, res) => {
  const data = await saleService.getSaleById(req.params.id);
  if (!data) return res.status(404).json({ message: 'Transaksi tidak ditemukan' });
  res.json({ data });
}));
router.get('/sales/:id/receipt', asyncHandler(async (req, res) => {
  const sale = await saleService.getSaleById(req.params.id);
  if (!sale) return res.status(404).json({ message: 'Transaksi tidak ditemukan' });

  const items = sale.items.map((item) => `
    <tr>
      <td>${escapeHtml(item.name)}<small>${escapeHtml(item.sku || '')}</small></td>
      <td class="number">${escapeHtml(item.quantity)}</td>
      <td class="number">${escapeHtml(formatReceiptCurrency(item.unit_price))}</td>
      <td class="number">${escapeHtml(formatReceiptCurrency(item.line_total))}</td>
    </tr>
  `).join('');

  res.set('Cache-Control', 'no-store').type('html').send(`<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Struk ${escapeHtml(sale.id)}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; background: #f3f4f6; color: #111827; font: 14px/1.45 Arial, sans-serif; }
    .receipt { width: 80mm; max-width: 100%; margin: 0 auto; padding: 20px; background: #fff; }
    header, .center { text-align: center; }
    header h1 { margin: 0 0 4px; font-size: 20px; }
    header p, .muted { margin: 2px 0; color: #4b5563; }
    .meta { margin: 18px 0; padding: 12px 0; border-top: 1px dashed #9ca3af; border-bottom: 1px dashed #9ca3af; }
    .meta div { display: flex; justify-content: space-between; gap: 12px; }
    .meta span:last-child { text-align: right; overflow-wrap: anywhere; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { padding: 6px 2px; border-bottom: 1px solid #9ca3af; text-align: left; }
    td { padding: 7px 2px; vertical-align: top; }
    td small { display: block; color: #6b7280; }
    .number { text-align: right; white-space: nowrap; }
    .total { display: flex; justify-content: space-between; margin-top: 12px; padding-top: 10px; border-top: 1px dashed #9ca3af; font-size: 16px; font-weight: bold; }
    .print-button { display: block; margin: 18px auto 0; padding: 10px 18px; border: 0; border-radius: 6px; background: #166534; color: white; font-size: 14px; cursor: pointer; }
    @media print {
      @page { size: 80mm auto; margin: 4mm; }
      body { padding: 0; background: #fff; }
      .receipt { width: 100%; max-width: none; padding: 0; }
      .print-button { display: none; }
    }
  </style>
</head>
<body>
  <main class="receipt">
    <header>
      <h1>${escapeHtml(sale.retail_name)}</h1>
      <p>${escapeHtml(sale.retail_code)}</p>
      <p class="muted">Bukti Transaksi</p>
    </header>
    <section class="meta">
      <div><span>No. Transaksi</span><span>${escapeHtml(sale.id)}</span></div>
      <div><span>Tanggal</span><span>${escapeHtml(sale.created_at)}</span></div>
      <div><span>Kasir</span><span>${escapeHtml(sale.cashier_name || 'Kasir')}</span></div>
      <div><span>Pembayaran</span><span>${escapeHtml(sale.payment_method)}</span></div>
      <div><span>Status</span><span>${escapeHtml(sale.status)}</span></div>
    </section>
    <table>
      <thead><tr><th>Barang</th><th class="number">Qty</th><th class="number">Harga</th><th class="number">Jumlah</th></tr></thead>
      <tbody>${items}</tbody>
    </table>
    <div class="total"><span>Total</span><span>${escapeHtml(formatReceiptCurrency(sale.total))}</span></div>
    <p class="center muted">Terima kasih telah berbelanja.</p>
    <button class="print-button" onclick="window.print()">Cetak Struk</button>
  </main>
</body>
</html>`);
}));
router.post('/sales/:id/pay', asyncHandler(async (req, res) => {
  const data = await saleService.markSalePaid(req.params.id);
  res.json({ message: 'Pembayaran berhasil, transaksi selesai', data });
}));
router.post('/sales/:id/cancel', asyncHandler(async (req, res) => {
  const data = await saleService.cancelSale(req.params.id);
  res.json({ message: 'Transaksi dibatalkan', data });
}));
// Backward-compatible endpoint
router.post('/kasir-jual', asyncHandler(async (req, res) => {
  const result = await saleService.createSale({ ...(req.body || {}), status: 'COMPLETED' });
  res.status(200).json({
    message: 'Transaksi berhasil!',
    sale_id: result.sale.id,
    total: result.sale.total,
    warnings: result.warnings
  });
}));

// Restock requests
router.post('/restock-requests', asyncHandler(async (req, res) => {
  const body = parseBody(restockSchema, req.body || {});
  const data = await restockService.createRestockRequest(body);
  res.status(201).json({ message: 'Permintaan restock berhasil dibuat', data });
}));
router.get('/restock-requests', asyncHandler(async (req, res) => {
  const data = await restockService.listRestockRequests({
    retailId: queryString(req.query.retail_id || req.query.retailId),
    status: queryString(req.query.status)
  });
  res.json({ data });
}));
router.get('/restock-requests/:id', asyncHandler(async (req, res) => {
  const data = await restockService.getRestockRequest(req.params.id);
  if (!data) return res.status(404).json({ message: 'Permintaan restock tidak ditemukan' });
  res.json({ data });
}));
router.post('/restock-requests/:id/status', asyncHandler(async (req, res) => {
  const body = parseBody(restockStatusSchema, req.body || {});
  const data = await restockService.updateRestockStatus(req.params.id, body);
  res.json({ message: 'Status permintaan restock diperbarui', data });
}));
router.post('/restock-requests/:id/confirm', asyncHandler(async (req, res) => {
  const data = await restockService.updateRestockStatus(req.params.id, {
    status: 'RECEIVED',
    note: req.body?.note
  });
  res.json({ message: 'Penerimaan barang restock dikonfirmasi, stok bertambah', data });
}));

// Dashboard
router.get('/dashboard/overview', asyncHandler(async (req, res) => {
  const data = await dashboardService.getOverview({
    retailId: queryString(req.query.retail_id || req.query.retailId),
    from: queryString(req.query.from),
    to: queryString(req.query.to)
  });
  res.json({ data });
}));
router.get('/dashboard/retails/compare', asyncHandler(async (req, res) => {
  const data = await dashboardService.getProfitByRetail({
    from: queryString(req.query.from),
    to: queryString(req.query.to)
  });
  res.json({ data });
}));
router.get('/dashboard/items/analysis', asyncHandler(async (req, res) => {
  const data = await dashboardService.getItemAnalysis({
    retailId: queryString(req.query.retail_id || req.query.retailId),
    from: queryString(req.query.from),
    to: queryString(req.query.to),
    limit: queryString(req.query.limit)
  });
  res.json({ data });
}));

export default router;
