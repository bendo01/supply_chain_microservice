import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import cors from "cors";
import dotenv from "dotenv";

import commodityRoutes from "./routes/commodityRoutes";
import categoryRoutes from "./routes/categoryRoutes";
import { authenticate, requireOwner } from "./middleware/auth";
import { probeServices } from "./utils/serviceIntegration";

dotenv.config({ quiet: true });

// JWT_SECRET wajib ada (harus sama dengan yang dipakai ms_01_gateway)
if (!process.env.JWT_SECRET) {
    console.error("JWT_SECRET belum diisi di file .env");
    process.exit(1);
}

const app = express();

// ==========================================
// RATE LIMITING
// ==========================================
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 menit
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: {
        message: "Terlalu banyak permintaan. Silakan coba lagi nanti."
    }
});

// Security headers
app.use(helmet());

// CORS
app.use(cors());

// Batas ukuran JSON request
app.use(express.json({
    limit: "100kb"
}));

// Rate limiting API
app.use("/commodities", apiLimiter);
app.use("/categories", apiLimiter);

// Halaman utama
app.get("/", (_req, res) => {
    res.json({
        message: "Commodity Microservice berjalan",
        service: "ms_02_commodity"
    });
});

// API barang (sesuai SRS):
// - GET daftar & detail      : semua pengguna yang login
// - POST/PUT/DELETE          : OWNER
// - GET /:id/price-histories : OWNER
app.use(
    "/commodities",
    authenticate,
    (req, res, next) => {
        const butuhOwner = req.method !== "GET" || /\/price-histories\/?$/.test(req.path);
        return butuhOwner ? requireOwner(req, res, next) : next();
    },
    commodityRoutes
);

// API kategori:
// - GET daftar      : semua pengguna yang login (dibutuhkan filter barang di UI)
// - POST/PUT/DELETE : OWNER
app.use(
    "/categories",
    authenticate,
    (req, res, next) => {
        if (req.method === "GET") {
            return next();
        }

        return requireOwner(req, res, next);
    },
    categoryRoutes
);

// Integrasi lintas-microservice
const integrationStatus = async (_req: express.Request, res: express.Response) => {
    const services = await probeServices();
    const reachable = services.filter((service) => service.reachable).length;
    res.json({
        message: "Status integrasi lintas-microservice",
        data: { reachable, total: services.length, services }
    });
};

app.get("/integrations/status", integrationStatus);
app.get("/api/commodity/integrations/status", integrationStatus);

// Alias gateway: gateway mengirim /api/commodity/* ke upstream.
app.use("/api/commodity/commodities", apiLimiter, authenticate,
    (req, res, next) => {
        const butuhOwner = req.method !== "GET" || /\/price-histories\/?$/.test(req.path);
        return butuhOwner ? requireOwner(req, res, next) : next();
    },
    commodityRoutes
);
app.use("/api/commodity/categories", apiLimiter, authenticate,
    (req, res, next) => req.method === "GET" ? next() : requireOwner(req, res, next),
    categoryRoutes
);

// Menjalankan server
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.BIND_HOST;

if (HOST) {
    app.listen(PORT, HOST, () => {
        console.log(`Commodity Server berjalan di http://${HOST}:${PORT}`);
    });
} else {
    app.listen(PORT, () => {
        console.log(`Commodity Server berjalan di http://localhost:${PORT}`);
    });
}
