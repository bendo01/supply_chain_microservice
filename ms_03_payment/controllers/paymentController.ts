import type { Request, Response } from "express";
import QRCode from "qrcode";
import paymentService from "../services/paymentService";

// Membuat transaksi pembayaran
export async function create(req: Request, res: Response) {
    try {
        const { sale_id, retail_id, method, amount } = req.body;

        if (!sale_id || !retail_id || !method || amount === undefined) {
            return res.status(400).json({
                message: "sale_id, retail_id, method, dan amount wajib diisi"
            });
        }

        if (!["CASH", "QRIS"].includes(method)) {
            return res.status(400).json({
                message: "Metode pembayaran harus CASH atau QRIS"
            });
        }

        const numericAmount = Number(amount);
        if (
            !Number.isFinite(numericAmount) ||
            numericAmount <= 0 ||
            Math.abs(numericAmount * 100 - Math.round(numericAmount * 100)) > 0.000001
        ) {
            return res.status(400).json({
                message: "Jumlah pembayaran harus positif dan maksimal dua angka desimal"
            });
        }

        const data = await paymentService.createPayment({
            sale_id,
            retail_id,
            method,
            amount: Number(amount),
            idempotency_key: req.get("Idempotency-Key") || null
        });

        res.status(201).json({
            message: "Transaksi pembayaran berhasil dibuat",
            data
        });

    } catch (error: any) {
        res.status(500).json({
            message: "Gagal membuat pembayaran",
            error: error.message
        });
    }
}

// Menampilkan semua pembayaran
export async function getAll(_req: Request, res: Response) {
    try {
        const data = await paymentService.getAllPayments();

        res.json({
            message: "Data pembayaran berhasil diambil",
            data
        });
    } catch (error: any) {
        res.status(500).json({
            message: "Gagal mengambil pembayaran",
            error: error.message
        });
    }
}

// Menampilkan detail pembayaran
export async function getById(req: Request, res: Response) {
    try {
        const data = await paymentService.getPaymentById(String(req.params.id || ""));

        if (!data) {
            return res.status(404).json({
                message: "Pembayaran tidak ditemukan"
            });
        }

        res.json(data);
    } catch (error: any) {
        res.status(500).json({
            message: "Gagal mengambil detail pembayaran",
            error: error.message
        });
    }
}

// Memproses pembayaran Cash
export async function payCash(req: Request, res: Response) {
    try {
        const { received_amount, cashier_id } = req.body;

        if (
            received_amount === undefined ||
            !Number.isFinite(Number(received_amount)) ||
            Number(received_amount) < 0
        ) {
            return res.status(400).json({
                message: "received_amount harus berupa angka yang valid"
            });
        }

        const data = await paymentService.payCash(
            String(req.params.id || ""),
            { received_amount, cashier_id }
        );

        res.json({
            message: "Pembayaran Cash berhasil",
            data
        });

    } catch (error: any) {
        res.status(400).json({
            message: "Pembayaran Cash gagal",
            error: error.message
        });
    }
}

// Membuat QRIS simulasi
export async function createQris(req: Request, res: Response) {
    try {
        const qris = await paymentService.createQris(String(req.params.id || ""));
        const qrImage = await QRCode.toDataURL(qris.qr_payload);

        res.json({
            message: "QRIS simulasi berhasil dibuat",
            data: qris,
            qr_image: qrImage
        });

    } catch (error: any) {
        res.status(400).json({
            message: error.message
        });
    }
}

// Simulasi pembayaran QRIS
export async function simulateQris(req: Request, res: Response) {
    try {
        const result = await paymentService.simulateQris(String(req.params.id || ""));

        res.json(result);

    } catch (error: any) {
        res.status(400).json({
            message: error.message
        });
    }
}

// Membatalkan pembayaran
export async function fail(req: Request, res: Response) {
    try {
        const data = await paymentService.failPayment(String(req.params.id || ""));

        res.json({
            message: "Pembayaran ditandai gagal.",
            data
        });

    } catch (error: any) {
        res.status(400).json({
            message: error.message
        });
    }
}

// Callback pembayaran QRIS dari provider
export async function qrisCallback(req: Request, res: Response) {
    try {
        const signature = String(req.headers["x-qris-signature"] || req.body?.signature || "");
        const result = await paymentService.processQrisCallback(req.body, signature);
        res.status(200).json({
            message: result.duplicate ? "Callback sudah pernah diproses" : "Callback QRIS diproses",
            data: result
        });
    } catch (error: any) {
        const invalidSignature = /signature/i.test(error.message);
        res.status(invalidSignature ? 401 : 400).json({ message: error.message });
    }
}

// Memeriksa kedaluwarsa QRIS
export async function expireQris(req: Request, res: Response) {
    try {
        const data = await paymentService.expireQris(String(req.params.id || ""));

        res.json(data);

    } catch (error: any) {
        res.status(400).json({
            message: error.message
        });
    }
}

export default {
    create,
    getAll,
    getById,
    payCash,
    createQris,
    simulateQris,
    qrisCallback,
    fail,
    expireQris
};
