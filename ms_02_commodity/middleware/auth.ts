// Pemeriksaan token dan peran pengguna.
// Token dibuat oleh ms_01_auth; di sini hanya diperiksa memakai
// JWT_SECRET yang sama.
import type { NextFunction, Request, Response } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";

interface GatewayJwtPayload extends JwtPayload {
  sub?: string;
  username?: string;
  name?: string;
  role?: string;
}

// Memastikan permintaan membawa token yang valid.
// Jika valid, data pengguna disimpan di req.user (id, username, name, role).
export function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ message: "Token tidak ditemukan. Silakan login." });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET as string) as GatewayJwtPayload;
    const role = String(payload.role || "");
    req.user = {
      id: String(payload.sub || ""),
      username: payload.username || "",
      // Token gateway tidak membawa nama; riwayat harga tetap butuh label.
      name: payload.name || payload.username || role,
      role
    };
    next();
  } catch {
    return res.status(401).json({ message: "Token tidak valid atau sudah kedaluwarsa." });
  }
}

// Membatasi akses hanya untuk peran OWNER (sesuai SRS)
export function requireOwner(req: Request, res: Response, next: NextFunction) {
  if (String(req.user?.role || "").toUpperCase() !== "OWNER") {
    return res.status(403).json({ message: "Hanya OWNER yang boleh melakukan ini." });
  }
  next();
}
