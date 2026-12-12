# ms-04-retail (Retail Service)

Service **Retail** untuk tugas microservices rantai pasok. Bagian ini mencakup tanggung jawab:
- **Kasir (POS)**: transaksi penjualan multi-item, metode bayar tunai/QRIS (simulasi), riwayat & pembatalan.
- **Stok retail**: lihat stok per retail, stok tersedia vs reserved, minimum stok, set/atur stok.
- **Kelola produk**: owner dapat menambah produk dan memperbarui SKU, nama, satuan, harga jual, serta harga modal.
- **Permintaan restock**: buat permintaan restock ke gudang, alur status (REQUESTED → APPROVED → SHIPPED → RECEIVED/CANCELLED), konfirmasi penerimaan menambah stok.
- **Dashboard**: ringkasan omzet/transaksi/laba-rugi (HPP/COGS), penjualan harian, analisis barang terjual, perbandingan antar retail, peringatan stok menipis.

> Microservice API tanpa antarmuka web sendiri; seluruh UI berada di Gateway (`ms_01_gateway`).

## Stack
- TypeScript, Bun 1.4+, Express
- SQLite (`bun:sqlite`, file `src/database/retail.sqlite`)

## Struktur
- `src/database/schema.sqlite.sql`, `src/database/seed.sqlite.sql` — skema dan data contoh (2 retail, 4 komoditas, stok awal dengan UUID yang selaras dengan Gateway dan service lain)
- `src/config/db.ts` — adaptor SQLite (`bun:sqlite`)
- `src/services/` — logika bisnis TypeScript (retail, stock, sales/POS, restock, dashboard)
- `src/routes/index.ts` — definisi REST API `/api/*`
- `src/server.ts` — bootstrap Express
- `src/scripts/setup-db.ts` — membuat skema dan data contoh

## Setup & Menjalankan
```bash
cp .env.example .env     # PORT, BIND_HOST, DB_PATH (relatif terhadap src/)
bun install
bun run setup-db         # tambah --fresh untuk mengulang dari awal
bun run start            # http://127.0.0.1:8083/api/health
```

Untuk pengembangan dan pemeriksaan tipe TypeScript:
```bash
bun run dev
bun test
bun run typecheck
```

Pengujian alur penjualan memakai database SQLite in-memory dan tidak mengubah database aplikasi.

Di Windows, `jalankan.bat` menjalankan langkah yang sama.

## API Utama
Base URL: `/api`

- **Health**
  - `GET /health`
- **Retail**
  - `GET /retails`, `GET /retails/:id`, `POST /retails`, `PUT /retails/:id`, `DELETE /retails/:id` (soft deactivate)
- **Commodity & Stok**
  - `GET /commodities`
  - `POST /commodities` `{ sku, name, unit, selling_price, cost_price }`
  - `PUT /commodities/:id` `{ sku, name, unit, selling_price, cost_price }`
  - `GET /stocks?retail_id=`
  - `POST /stocks` `{ retail_id, commodity_id, quantity?, min_stock? }`
- **POS / Sales**
  - `POST /sales` `{ retail_id, cashier_name?, payment_method?, status?, items:[{commodity_id, quantity}] }` — membuat transaksi (default COMPLETED), validasi & potong stok atomik, hitung total dari harga/HPP komoditas, beri warning jika stok menipis.
  - `GET /sales?retail_id=&status=&from=&to=&limit=`
  - `GET /sales/:id`
  - `POST /sales/:id/pay` — selesaikan transaksi PENDING (release reservasi → deduct)
  - `POST /sales/:id/cancel` — batalkan (kembalikan stok jika COMPLETED, lepas reservasi jika PENDING)
  - `POST /kasir-jual` — endpoint kompatibilitas lama
- **Restock Request**
  - `POST /restock-requests` `{ retail_id, requested_by?, note?, items:[{commodity_id, quantity}] }`
  - `GET /restock-requests?retail_id=&status=`
  - `GET /restock-requests/:id`
  - `POST /restock-requests/:id/status` `{ status }` (REQUESTED→APPROVED→SHIPPED→RECEIVED/CANCELLED; RECEIVED menambah stok)
  - `POST /restock-requests/:id/confirm` — konfirmasi penerimaan (set RECEIVED)
- **Dashboard**
  - `GET /dashboard/overview?retail_id=&from=&to=` — transaksi, omzet, COGS, laba, rata-rata, item terjual, tren harian, stok menipis
  - `GET /dashboard/retails/compare?from=&to=` — perbandingan laba-rugi per retail
  - `GET /dashboard/items/analysis?retail_id=&from=&to=&limit=` — analisis barang terjual (qty, omzet, laba)

## Catatan Integrasi Microservice
- Dalam arsitektur penuh, request dari klien masuk lewat **Gateway** (`ms_01_gateway`, autentikasi JWT & otorisasi per peran) dan Gateway memanggil REST API service ini (`auth: none`).
- Service ini sudah memisahkan concern (POS/sales, stock, restock, dashboard) dan memakai transaksi DB (`BEGIN IMMEDIATE`) untuk mencegah oversell pada stok.
- Untuk integrasi lanjutan: harga/HPP dapat diambil dari service **Commodity**, pembuatan/konsolidasi pembayaran dari **Payment** (`payment.paid/failed`), dan permintaan/pengiriman barang disinkronkan dengan **Warehouse/Distribution** melalui event/status (mis. `retail.stock.low`, `restock.requested`, `shipment.delivered`).
