import type { Request, Response } from "express";
import commodityService from "../services/commodityService";
import messages from "../utils/messages";
import validators from "../utils/validators";

// Controller pagination dan pencarian IDs: menerima page, limit, q, category_id, atau ids dari URL.
export async function getAll(req: Request, res: Response) {
    try {
        const { q, category_id, ids } = req.query;

        if (ids !== undefined) {
            const idList = String(ids)
                .split(",")
                .map((id) => id.trim())
                .filter((id) => id !== "");

            if (idList.length === 0) {
                return res.status(400).json({
                    message: "Parameter ids tidak boleh kosong."
                });
            }

            if (idList.length > 100) {
                return res.status(400).json({
                    message: "Maksimal 100 ID barang dalam satu request."
                });
            }

            for (const id of idList) {
                const idError = validators.validateId(id);

                if (idError) {
                    return res.status(400).json({
                        message: `ID barang tidak valid: ${id}`
                    });
                }
            }

            const uniqueIds = [...new Set(idList)];
            const data = await commodityService.getCommoditiesByIds(uniqueIds);

            return res.status(200).json({
                message: "Data barang berhasil diambil.",
                data
            });
        }

        // Jika parameter tidak dikirim, mulai dari halaman 1 dengan 10 barang.
        const page = Number(req.query.page || 1);
        const limit = Number(req.query.limit || 10);

        const result = await commodityService.getAllCommodities({
            ...(typeof q === "string" ? { q } : {}),
            ...(typeof category_id === "string" ? { category_id } : {}),
            page,
            limit
        });

        return res.status(200).json({
            message: "Data barang berhasil diambil.",
            data: result.data,
            // Frontend memakai pagination untuk membuat tombol Next dan Previous.
            pagination: result.pagination
        });

    } catch (error) {
        console.error("Gagal mengambil data barang:", error);

        return res.status(500).json({
            message: messages.SERVER_ERROR
        });
    }
}

// Menampilkan barang berdasarkan ID
export async function getById(req: Request, res: Response) {
    try {
        const id = String(req.params.id || "");
        const idError = validators.validateId(id);

        if (idError) {
            return res.status(400).json({
                message: idError
            });
        }

        const data = await commodityService.getCommodityById(id);

        if (!data) {
            return res.status(404).json({
                message: messages.COMMODITY.NOT_FOUND
            });
        }

        return res.status(200).json({
            message: "Data barang berhasil ditemukan.",
            data
        });

    } catch (error) {
        console.error("Gagal mengambil detail barang:", error);

        return res.status(500).json({
            message: messages.SERVER_ERROR
        });
    }
}

// Menambahkan barang
export async function create(req: Request, res: Response) {
    try {
        const {
            sku,
            name,
            category_id,
            unit,
            cost_price,
            selling_price,
            image_url
        } = req.body;

        // Validasi seluruh data barang
        const validationError =
            validators.validateCommodity(req.body);

        if (validationError) {
            return res.status(400).json({
                message: validationError
            });
        }

        const data = await commodityService.createCommodity({
            sku: sku.trim(),
            name: name.trim(),
            category_id,
            unit: unit.trim(),
            cost_price: Number(cost_price),
            selling_price: Number(selling_price),
            image_url: image_url?.trim() || null
        });

        return res.status(201).json({
            message: messages.COMMODITY.CREATED,
            data
        });

    } catch (error: any) {
        console.error("Gagal menambahkan barang:", error);

        if (error.code === "P2002" || error.code === "23505") {
            return res.status(409).json({
                message: "SKU barang sudah digunakan."
            });
        }

        if (error.code === "P2003" || error.code === "23503") {
            return res.status(400).json({
                message: "Kategori tidak ditemukan atau relasi data tidak valid."
            });
        }

        return res.status(500).json({
            message: messages.SERVER_ERROR
        });
    }
}

// Mengubah data barang
export async function update(req: Request, res: Response) {
    try {
        const id = String(req.params.id || "");
        const {
            sku,
            name,
            category_id,
            unit,
            cost_price,
            selling_price,
            image_url
        } = req.body;

        // Validasi ID
        const idError = validators.validateId(id);

        if (idError) {
            return res.status(400).json({
                message: idError
            });
        }

        // Validasi seluruh data barang
        const validationError =
            validators.validateCommodity(req.body);

        if (validationError) {
            return res.status(400).json({
                message: validationError
            });
        }

        // Pastikan data pengguna tersedia
        if (!req.user || !req.user.id || !req.user.name) {
            return res.status(401).json({
                message: "Pengguna belum terautentikasi."
            });
        }

        const data = await commodityService.updateCommodity(
            id,
            {
                sku: sku.trim(),
                name: name.trim(),
                category_id,
                unit: unit.trim(),
                cost_price: Number(cost_price),
                selling_price: Number(selling_price),
                image_url: image_url?.trim() || null
            },
            {
                id: req.user.id,
                name: req.user.name
            }
        );

        if (!data) {
            return res.status(404).json({
                message: messages.COMMODITY.NOT_FOUND
            });
        }

        return res.status(200).json({
            message: messages.COMMODITY.UPDATED,
            data
        });

    } catch (error: any) {
        console.error("Gagal mengubah barang:", error);

        if (error.code === "P2002" || error.code === "23505") {
            return res.status(409).json({
                message: "SKU barang sudah digunakan."
            });
        }

        if (error.code === "P2003" || error.code === "23503") {
            return res.status(400).json({
                message: "Kategori tidak ditemukan atau relasi data tidak valid."
            });
        }

        return res.status(500).json({
            message: messages.SERVER_ERROR
        });
    }
}

// Menonaktifkan barang
export async function deactivate(req: Request, res: Response) {
    try {
        const id = String(req.params.id || "");
        const idError = validators.validateId(id);

        if (idError) {
            return res.status(400).json({
                message: idError
            });
        }

        const data = await commodityService.deactivateCommodity(id);

        if (!data) {
            return res.status(404).json({
                message: messages.COMMODITY.NOT_FOUND
            });
        }

        return res.status(200).json({
            message: "Barang berhasil dinonaktifkan.",
            data
        });

    } catch (error) {
        console.error("Gagal menonaktifkan barang:", error);

        return res.status(500).json({
            message: messages.SERVER_ERROR
        });
    }
}

export default {
    getAll,
    getById,
    create,
    update,
    deactivate
};
