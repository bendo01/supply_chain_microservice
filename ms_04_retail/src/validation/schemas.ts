import { z } from 'zod';

const saleItemSchema = z.object({
  commodity_id: z.string().min(1).optional(),
  commodityId: z.string().min(1).optional(),
  quantity: z.union([z.number(), z.string()]).optional(),
  qty: z.union([z.number(), z.string()]).optional()
}).refine((item) => item.commodity_id || item.commodityId, {
  message: 'commodity_id wajib diisi'
});

export const saleSchema = z.object({
  retail_id: z.string().min(1).optional(),
  retailId: z.string().min(1).optional(),
  cashier_name: z.string().optional(),
  cashierName: z.string().optional(),
  payment_method: z.string().optional(),
  paymentMethod: z.string().optional(),
  status: z.string().optional(),
  commodity_id: z.string().min(1).optional(),
  quantity: z.union([z.number(), z.string()]).optional(),
  qty: z.union([z.number(), z.string()]).optional(),
  items: z.array(saleItemSchema).optional()
}).refine((body) => body.retail_id || body.retailId, {
  message: 'retail_id wajib diisi'
}).refine((body) =>
  (Array.isArray(body.items) && body.items.length > 0) ||
  (body.commodity_id && body.quantity != null), {
  message: 'Item penjualan tidak boleh kosong'
});

const restockItemSchema = z.object({
  commodity_id: z.string().min(1).optional(),
  commodityId: z.string().min(1).optional(),
  quantity: z.union([z.number(), z.string()]).optional(),
  qty: z.union([z.number(), z.string()]).optional()
}).refine((item) => item.commodity_id || item.commodityId, {
  message: 'commodity_id wajib diisi'
});

export const restockSchema = z.object({
  retail_id: z.string().min(1).optional(),
  retailId: z.string().min(1).optional(),
  requested_by: z.string().optional(),
  requestedBy: z.string().optional(),
  note: z.string().nullable().optional(),
  items: z.array(restockItemSchema).min(1, 'items restock wajib diisi')
}).refine((body) => body.retail_id || body.retailId, {
  message: 'retail_id wajib diisi'
});

export const stockSchema = z.object({
  retail_id: z.string().min(1).optional(),
  retailId: z.string().min(1).optional(),
  commodity_id: z.string().min(1).optional(),
  commodityId: z.string().min(1).optional(),
  quantity: z.union([z.number(), z.string(), z.null()]).optional(),
  min_stock: z.union([z.number(), z.string(), z.null()]).optional(),
  minStock: z.union([z.number(), z.string(), z.null()]).optional()
}).refine((body) => (body.retail_id || body.retailId) && (body.commodity_id || body.commodityId), {
  message: 'retail_id dan commodity_id wajib diisi'
});

export const restockStatusSchema = z.object({
  status: z.enum(['REQUESTED', 'APPROVED', 'SHIPPED', 'RECEIVED', 'CANCELLED']),
  note: z.string().optional()
});
