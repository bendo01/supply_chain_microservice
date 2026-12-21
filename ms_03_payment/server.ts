import express from "express";
import cors from "cors";
import dotenv from "dotenv";

import paymentRoutes from "./routes/paymentRoutes";
import paymentService from "./services/paymentService";

dotenv.config({ quiet: true });

const app = express();

app.use(cors());
app.use(express.json());

// Halaman utama
app.get("/", (_req, res) => {
    res.json({
        message: "Payment Microservice berjalan",
        service: "ms_03_payment"
    });
});

// Endpoint Payment
app.use("/payments", paymentRoutes);

const PORT = Number(process.env.PORT || 8082);
const HOST = process.env.BIND_HOST;

if (HOST) {
    app.listen(PORT, HOST, () => {
        console.log(`Payment Server berjalan di http://${HOST}:${PORT}`);
    });
} else {
    app.listen(PORT, () => {
        console.log(`Payment Server berjalan di http://localhost:${PORT}`);
    });
}

const outboxInterval = setInterval(() => {
    void paymentService.publishOutboxEvents();
}, 5000);

const expirationIntervalMs = Number(process.env.QRIS_EXPIRATION_INTERVAL_MS || 30000);
const expirationInterval = setInterval(() => {
    void paymentService.expireAllQris();
}, expirationIntervalMs);

outboxInterval.unref?.();
expirationInterval.unref?.();
