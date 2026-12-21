import crypto from "node:crypto";
import db from "../config/database";

export interface CreatePaymentInput {
    sale_id: string;
    retail_id: string;
    method: "CASH" | "QRIS";
    amount: number;
    idempotency_key?: string | null;
}

export interface PayCashInput {
    received_amount: number | string;
    cashier_id?: string | null;
}

// Membuat transaksi pembayaran
export async function createPayment(data: CreatePaymentInput) {
    if (!Number.isFinite(data.amount) || data.amount <= 0) {
        throw new Error("Jumlah pembayaran harus lebih besar dari 0");
    }

    if (Math.abs(data.amount * 100 - Math.round(data.amount * 100)) > 0.000001) {
        throw new Error("Jumlah pembayaran maksimal memiliki dua angka desimal");
    }

    if (data.idempotency_key) {
        const existing = await db.query(
            `SELECT * FROM payments WHERE idempotency_key = $1`,
            [data.idempotency_key]
        );

        const previous = existing.rows[0];
        if (previous) {
            const sameRequest =
                previous.sale_id === data.sale_id &&
                previous.retail_id === data.retail_id &&
                previous.method === data.method &&
                Number(previous.amount) === data.amount;

            if (!sameRequest) {
                throw new Error("Idempotency-Key sudah digunakan untuk permintaan pembayaran lain");
            }

            return { ...previous, idempotent_replay: true };
        }
    }

    const existingSale = await db.query(
        `SELECT * FROM payments WHERE sale_id = $1`,
        [data.sale_id]
    );
    if (existingSale.rows[0]) {
        return { ...existingSale.rows[0], idempotent_replay: true };
    }

    const result = await db.query(
        `INSERT INTO payments
        (sale_id, retail_id, method, amount, idempotency_key)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING *`,
        [
            data.sale_id,
            data.retail_id,
            data.method,
            data.amount,
            data.idempotency_key ?? null
        ]
    );

    return { ...result.rows[0], idempotent_replay: false };
}

// Mengambil semua transaksi
export async function getAllPayments() {
    const result = await db.query(
        `SELECT *
         FROM payments
         ORDER BY created_at DESC`
    );

    return result.rows;
}

// Mengambil transaksi berdasarkan ID
export async function getPaymentById(id: string) {
    const result = await db.query(
        "SELECT * FROM payments WHERE id = $1",
        [id]
    );

    return result.rows[0];
}

// Memproses pembayaran Cash
export async function payCash(paymentId: string, data: PayCashInput) {
    const client = await db.connect();

    try {
        await client.query("BEGIN");

        const paymentResult = await client.query(
            `SELECT *
             FROM payments
             WHERE id = $1
             FOR UPDATE`,
            [paymentId]
        );

        const payment = paymentResult.rows[0];

        if (!payment) {
            throw new Error("Transaksi pembayaran tidak ditemukan");
        }

        if (payment.method !== "CASH") {
            throw new Error("Metode pembayaran bukan CASH");
        }

        if (payment.status !== "PENDING") {
            throw new Error("Transaksi bukan berstatus PENDING");
        }

        const received = Number(data.received_amount);
        const amount = Number(payment.amount);

        if (!Number.isFinite(received) || received < amount) {
            throw new Error("Uang yang diterima tidak mencukupi");
        }

        const change = received - amount;

        await client.query(
            `INSERT INTO cash_payments
            (payment_id, received_amount, change_amount, cashier_id)
            VALUES ($1, $2, $3, $4)`,
            [
                paymentId,
                received,
                change,
                data.cashier_id || null
            ]
        );

        const updated = await client.query(
            `UPDATE payments
             SET status = 'PAID',
                 paid_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [paymentId]
        );

        await appendOutbox(client, "payment", paymentId, "payment.paid", {
            payment_id: paymentId,
            sale_id: payment.sale_id,
            retail_id: payment.retail_id,
            method: "CASH",
            amount: amount
        });

        await client.query("COMMIT");

        return {
            payment: updated.rows[0],
            received_amount: received,
            change_amount: change
        };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

// Membuat QRIS simulasi
export async function createQris(paymentId: string) {
    const client = await db.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query(
            `SELECT * FROM payments
             WHERE id = $1
             FOR UPDATE`,
            [paymentId]
        );

        const payment = result.rows[0];

        if (!payment) {
            throw new Error("Pembayaran tidak ditemukan");
        }

        if (payment.method !== "QRIS") {
            throw new Error("Metode pembayaran bukan QRIS");
        }

        if (payment.status !== "PENDING") {
            throw new Error("Pembayaran bukan berstatus PENDING");
        }

        const existing = await client.query(
            `SELECT * FROM qris_transactions
             WHERE payment_id = $1`,
            [paymentId]
        );

        if (existing.rows.length > 0) {
            await client.query("COMMIT");
            return existing.rows[0];
        }

        const qrPayload =
            `SIMULATED-QRIS-${payment.id}-${payment.amount}`;

        const providerRef =
            `QRIS-SIM-${Date.now()}`;

        const qrisResult = await client.query(
            `INSERT INTO qris_transactions
             (payment_id, qr_payload, provider_ref, expired_at)
             VALUES ($1, $2, $3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+5 minutes'))
             RETURNING *`,
            [paymentId, qrPayload, providerRef]
        );

        await client.query("COMMIT");

        return qrisResult.rows[0];

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

// Simulasi pembayaran QRIS
export async function simulateQris(paymentId: string) {
    const client = await db.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query(
            `SELECT * FROM payments
             WHERE id = $1
             FOR UPDATE`,
            [paymentId]
        );

        const payment = result.rows[0];

        if (!payment) {
            throw new Error("Pembayaran tidak ditemukan");
        }

        if (payment.method !== "QRIS") {
            throw new Error("Metode pembayaran bukan QRIS");
        }

        if (payment.status !== "PENDING") {
            throw new Error("Pembayaran bukan berstatus PENDING");
        }

        const qrisResult = await client.query(
            `SELECT * FROM qris_transactions
             WHERE payment_id = $1
             FOR UPDATE`,
            [paymentId]
        );

        const qris = qrisResult.rows[0];

        if (!qris) {
            throw new Error("QRIS belum dibuat");
        }

        if (qris.expired_at && new Date(qris.expired_at) < new Date()) {
            await client.query(
                `UPDATE payments SET status = 'EXPIRED'
                 WHERE id = $1`,
                [paymentId]
            );

            await client.query(
                `UPDATE qris_transactions SET status = 'EXPIRED'
                 WHERE payment_id = $1`,
                [paymentId]
            );

            await appendOutbox(client, "payment", paymentId, "payment.failed", {
                payment_id: paymentId,
                sale_id: payment.sale_id,
                retail_id: payment.retail_id,
                reason: "QRIS_EXPIRED"
            });

            await client.query("COMMIT");

            return {
                message: "QRIS sudah kedaluwarsa",
                status: "EXPIRED"
            };
        }

        await client.query(
            `UPDATE qris_transactions
             SET status = 'PAID', callback_at = NOW()
             WHERE payment_id = $1`,
            [paymentId]
        );

        const updated = await client.query(
            `UPDATE payments
             SET status = 'PAID', paid_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [paymentId]
        );

        await appendOutbox(client, "payment", paymentId, "payment.paid", {
            payment_id: paymentId,
            sale_id: payment.sale_id,
            retail_id: payment.retail_id,
            method: "QRIS",
            amount: Number(payment.amount)
        });

        await client.query("COMMIT");

        return {
            message: "Simulasi pembayaran QRIS berhasil",
            payment: updated.rows[0]
        };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

// Membatalkan pembayaran CASH atau QRIS
export async function failPayment(paymentId: string) {
    const client = await db.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query(
            `SELECT *
             FROM payments
             WHERE id = $1
             FOR UPDATE`,
            [paymentId]
        );

        const payment = result.rows[0];

        if (!payment) {
            throw new Error("Pembayaran tidak ditemukan.");
        }

        if (payment.status !== "PENDING") {
            throw new Error(
                `Pembayaran tidak dapat dibatalkan. Status: ${payment.status}`
            );
        }

        const updated = await client.query(
            `UPDATE payments
             SET status = 'FAILED'
             WHERE id = $1
             RETURNING *`,
            [paymentId]
        );

        if (payment.method === "QRIS") {
            await client.query(
                `UPDATE qris_transactions
                 SET status = 'FAILED'
                 WHERE payment_id = $1`,
                [paymentId]
            );
        }

        await appendOutbox(client, "payment", paymentId, "payment.failed", {
            payment_id: paymentId,
            sale_id: payment.sale_id,
            retail_id: payment.retail_id,
            reason: "PAYMENT_CANCELLED"
        });

        await client.query("COMMIT");

        return updated.rows[0];

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

// Memeriksa kedaluwarsa QRIS
export async function expireQris(paymentId: string) {
    const client = await db.connect();

    try {
        await client.query("BEGIN");

        const result = await client.query(
            `SELECT *
             FROM payments
             WHERE id = $1
             FOR UPDATE`,
            [paymentId]
        );

        const payment = result.rows[0];

        if (!payment) {
            throw new Error("Pembayaran tidak ditemukan.");
        }

        if (payment.method !== "QRIS") {
            throw new Error("Pembayaran bukan QRIS.");
        }

        if (payment.status !== "PENDING") {
            await client.query("COMMIT");

            return {
                status: payment.status,
                expired: payment.status === "EXPIRED"
            };
        }

        const qris = await client.query(
            `SELECT *
             FROM qris_transactions
             WHERE payment_id = $1
             FOR UPDATE`,
            [paymentId]
        );

        if (!qris.rows[0]) {
            throw new Error("Data QRIS tidak ditemukan.");
        }

        const expiry = await client.query(
            `SELECT expired_at <= NOW() AS expired
             FROM qris_transactions
             WHERE payment_id = $1`,
            [paymentId]
        );

        if (!expiry.rows[0].expired) {
            await client.query("COMMIT");

            return {
                status: "PENDING",
                expired: false,
                expired_at: qris.rows[0].expired_at
            };
        }

        await client.query(
            `UPDATE payments
             SET status = 'EXPIRED'
             WHERE id = $1`,
            [paymentId]
        );

        await client.query(
            `UPDATE qris_transactions
             SET status = 'EXPIRED'
             WHERE payment_id = $1`,
            [paymentId]
        );

        await appendOutbox(client, "payment", paymentId, "payment.failed", {
            payment_id: paymentId,
            sale_id: payment.sale_id,
            retail_id: payment.retail_id,
            reason: "QRIS_EXPIRED"
        });

        await client.query("COMMIT");

        return {
            status: "EXPIRED",
            expired: true,
            message: "QRIS sudah kedaluwarsa."
        };

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function appendOutbox(client: any, aggregateType: string, aggregateId: string, eventType: string, payload: Record<string, unknown>) {
    await client.query(
        `INSERT INTO outbox_events
         (aggregate_type, aggregate_id, event_type, payload)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (aggregate_id, event_type) DO NOTHING`,
        [aggregateType, aggregateId, eventType, JSON.stringify(payload)]
    );
}

function timingSafeSignature(actual: string, expected: string): boolean {
    const actualBuffer = Buffer.from(actual);
    const expectedBuffer = Buffer.from(expected);
    return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function callbackSignature(payload: Record<string, unknown>): string {
    const secret = process.env.QRIS_SECRET;
    if (!secret) throw new Error("QRIS_SECRET belum dikonfigurasi");
    return crypto.createHmac("sha256", secret).update(JSON.stringify(payload)).digest("hex");
}

export interface QrisCallbackInput {
    provider_ref: string;
    status: "PAID" | "FAILED";
    amount?: number;
}

export async function processQrisCallback(payload: QrisCallbackInput, signature: string) {
    if (!payload.provider_ref || !["PAID", "FAILED"].includes(payload.status)) {
        throw new Error("Payload callback QRIS tidak valid");
    }

    const signedPayload: Record<string, unknown> = {
        provider_ref: payload.provider_ref,
        status: payload.status,
        ...(payload.amount !== undefined ? { amount: payload.amount } : {})
    };
    const expectedSignature = callbackSignature(signedPayload);
    if (!signature || !timingSafeSignature(signature.toLowerCase(), expectedSignature.toLowerCase())) {
        throw new Error("Signature callback QRIS tidak valid");
    }

    const client = await db.connect();
    try {
        await client.query("BEGIN");
        const qrisResult = await client.query(
            `SELECT q.*, p.sale_id, p.retail_id, p.amount AS payment_amount
             FROM qris_transactions q
             JOIN payments p ON p.id = q.payment_id
             WHERE q.provider_ref = $1
             FOR UPDATE`,
            [payload.provider_ref]
        );
        const qris = qrisResult.rows[0];
        if (!qris) throw new Error("Transaksi QRIS tidak ditemukan");

        if (payload.amount !== undefined && Number(payload.amount) !== Number(qris.payment_amount)) {
            throw new Error("Nominal callback QRIS tidak sesuai");
        }

        if (qris.expired_at && new Date(qris.expired_at) < new Date()) {
            await client.query(`UPDATE payments SET status = 'EXPIRED' WHERE id = $1 AND status = 'PENDING'`, [qris.payment_id]);
            await client.query(`UPDATE qris_transactions SET status = 'EXPIRED' WHERE id = $1 AND status = 'PENDING'`, [qris.id]);
            await appendOutbox(client, "payment", qris.payment_id, "payment.failed", {
                payment_id: qris.payment_id, sale_id: qris.sale_id, retail_id: qris.retail_id, reason: "QRIS_EXPIRED"
            });
            await client.query("COMMIT");
            return { duplicate: false, status: "EXPIRED", payment_id: qris.payment_id };
        }

        if (qris.status !== "PENDING") {
            await client.query("COMMIT");
            return { duplicate: true, status: qris.status, payment_id: qris.payment_id };
        }

        await client.query(
            `INSERT INTO callback_events (provider_ref, status)
             VALUES ($1, $2)
             ON CONFLICT(provider_ref) DO NOTHING`,
            [payload.provider_ref, payload.status]
        );

        const nextStatus = payload.status;
        await client.query(
            `UPDATE qris_transactions SET status = $1, callback_at = NOW() WHERE id = $2`,
            [nextStatus, qris.id]
        );
        await client.query(
            `UPDATE payments SET status = $1, paid_at = CASE WHEN $1 = 'PAID' THEN NOW() ELSE paid_at END
             WHERE id = $2 AND status = 'PENDING'`,
            [nextStatus, qris.payment_id]
        );

        if (nextStatus === "PAID") {
            await appendOutbox(client, "payment", qris.payment_id, "payment.paid", {
                payment_id: qris.payment_id, sale_id: qris.sale_id, retail_id: qris.retail_id,
                method: "QRIS", amount: Number(qris.payment_amount)
            });
        } else {
            await appendOutbox(client, "payment", qris.payment_id, "payment.failed", {
                payment_id: qris.payment_id, sale_id: qris.sale_id, retail_id: qris.retail_id, reason: "QRIS_CALLBACK_FAILED"
            });
        }

        await client.query("COMMIT");
        return { duplicate: false, status: nextStatus, payment_id: qris.payment_id };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

export async function expireAllQris() {
    const result = await db.query(
        `SELECT q.id, q.payment_id, p.sale_id, p.retail_id
         FROM qris_transactions q
         JOIN payments p ON p.id = q.payment_id
         WHERE q.status = 'PENDING' AND q.expired_at <= NOW()`
    );

    let expiredCount = 0;
    for (const qris of result.rows as any[]) {
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            await client.query(`UPDATE qris_transactions SET status = 'EXPIRED' WHERE id = $1 AND status = 'PENDING'`, [qris.id]);
            await client.query(`UPDATE payments SET status = 'EXPIRED' WHERE id = $1 AND status = 'PENDING'`, [qris.payment_id]);
            await appendOutbox(client, "payment", qris.payment_id, "payment.failed", {
                payment_id: qris.payment_id, sale_id: qris.sale_id, retail_id: qris.retail_id, reason: "QRIS_EXPIRED"
            });
            await client.query("COMMIT");
            expiredCount++;
        } catch {
            await client.query("ROLLBACK");
        } finally {
            client.release();
        }
    }
    return { expired: expiredCount };
}

export async function publishOutboxEvents(limit = 50) {
    const result = await db.query(
        `SELECT * FROM outbox_events WHERE status = 'PENDING' ORDER BY created_at ASC LIMIT $1`,
        [limit]
    );
    let published = 0;
    for (const event of result.rows as any[]) {
        console.log(`[event-publisher] ${event.event_type}`, event.payload);
        await db.query(
            `UPDATE outbox_events SET status = 'PUBLISHED', published_at = NOW() WHERE id = $1`,
            [event.id]
        );
        published++;
    }
    return { published };
}

export function createQrisCallbackSignature(payload: Record<string, unknown>) {
    return callbackSignature(payload);
}

export default {
    createPayment,
    getAllPayments,
    getPaymentById,
    payCash,
    createQris,
    simulateQris,
    failPayment,
    expireQris,
    appendOutbox,
    processQrisCallback,
    expireAllQris,
    publishOutboxEvents,
    createQrisCallbackSignature
};
