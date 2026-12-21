import db from "../config/database";

export interface CommodityFilters {
    q?: string;
    category_id?: string;
    page?: number;
    limit?: number;
}

export interface CommodityInput {
    sku: string;
    name: string;
    category_id: string;
    unit: string;
    cost_price: number;
    selling_price: number;
    image_url?: string | null;
}

export interface ChangeUser {
    id: string;
    name: string;
}

// ==========================================
// MENGAMBIL BARANG BERDASARKAN IDS
// ==========================================
export async function getCommoditiesByIds(ids: string[]) {
    const result = await db.query(
        `SELECT
            c.id,
            c.sku,
            c.name,
            c.category_id,
            c.unit,
            c.cost_price,
            c.selling_price,
            c.image_url,
            c.is_active,
            cat.name AS category_name
        FROM commodities c
        LEFT JOIN categories cat
            ON c.category_id = cat.id
        WHERE c.id IN (SELECT value FROM json_each($1))
        AND c.is_active = TRUE
        ORDER BY c.created_at DESC`,
        [ids]
    );

    return result.rows;
}

// ==========================================
// MENGAMBIL SEMUA BARANG AKTIF + PAGINATION
// ==========================================
// Service pagination: menghitung posisi awal data dan mengambil hanya satu halaman.
export async function getAllCommodities(filters: CommodityFilters = {}) {
    const {
        q,
        category_id,
        page = 1,
        limit = 10
    } = filters;

    // Offset menentukan baris awal. Contoh: page 2 dan limit 10 mulai dari baris 11.
    const offset = (page - 1) * limit;

    // Query pertama menghitung seluruh barang agar frontend tahu jumlah halaman.
    const countResult = await db.query<{ total: number | bigint }>(`
        SELECT COUNT(*) AS total
        FROM commodities c
        LEFT JOIN categories cat
            ON c.category_id = cat.id
        WHERE c.is_active = TRUE
        AND (
            $1 IS NULL
            OR c.name LIKE '%' || $1 || '%'
            OR c.sku LIKE '%' || $1 || '%'
            OR cat.name LIKE '%' || $1 || '%'
        )
        AND (
            $2 IS NULL
            OR c.category_id = $2
        )
    `, [
        q || null,
        category_id || null
    ]);

    // Query kedua memakai LIMIT dan OFFSET untuk mengambil hanya halaman yang diminta.
    const dataResult = await db.query(`
        SELECT
            c.id,
            c.sku,
            c.name,
            c.category_id,
            c.unit,
            c.cost_price,
            c.selling_price,
            c.image_url,
            c.is_active,
            cat.name AS category_name
        FROM commodities c
        LEFT JOIN categories cat
            ON c.category_id = cat.id
        WHERE c.is_active = TRUE
        AND (
            $1 IS NULL
            OR c.name LIKE '%' || $1 || '%'
            OR c.sku LIKE '%' || $1 || '%'
            OR cat.name LIKE '%' || $1 || '%'
        )
        AND (
            $2 IS NULL
            OR c.category_id = $2
        )
        ORDER BY c.created_at DESC
        LIMIT $3 OFFSET $4
    `, [
        q || null,
        category_id || null,
        limit,
        offset
    ]);

    const totalItems = Number(countResult.rows[0]?.total ?? 0);
    const totalPages = Math.ceil(totalItems / limit);

    return {
        data: dataResult.rows,
        pagination: {
            page,
            currentPage: page,
            limit,
            totalItems,
            totalPages,
            // Nilai ini dipakai frontend untuk menampilkan atau menyembunyikan tombol.
            hasNextPage: page < totalPages,
            hasPreviousPage: page > 1
        }
    };
}

// ==========================================
// MENGAMBIL BARANG BERDASARKAN ID
// ==========================================
export async function getCommodityById(id: string) {
    const result = await db.query(
        "SELECT * FROM commodities WHERE id = $1",
        [id]
    );

    return result.rows[0];
}

// ==========================================
// MENAMBAHKAN BARANG
// ==========================================
export async function createCommodity(data: CommodityInput) {
    const result = await db.query(
        `INSERT INTO commodities
        (sku, name, category_id, unit, cost_price,
         selling_price, image_url)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING *`,
        [
            data.sku,
            data.name,
            data.category_id,
            data.unit,
            data.cost_price,
            data.selling_price,
            data.image_url || null
        ]
    );

    return result.rows[0];
}

// ==========================================
// MENGUBAH BARANG + PRICE HISTORY
// ==========================================
export async function updateCommodity(id: string, data: CommodityInput, user: ChangeUser) {
    const client = await db.connect();

    try {
        await client.query("BEGIN");

        // Ambil data lama
        const oldResult = await client.query(
            `SELECT id, cost_price, selling_price
             FROM commodities
             WHERE id = $1
             AND is_active = TRUE
             FOR UPDATE`,
            [id]
        );

        if (oldResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return null;
        }

        const oldData = oldResult.rows[0];

        if (!oldData) {
            await client.query("ROLLBACK");
            return null;
        }

        // Bandingkan harga lama dan baru
        const priceChanged =
            Number(oldData.cost_price) !== Number(data.cost_price) ||
            Number(oldData.selling_price) !== Number(data.selling_price);

        // Update barang
        const updateResult = await client.query(
            `UPDATE commodities
             SET
                sku = $1,
                name = $2,
                category_id = $3,
                unit = $4,
                cost_price = $5,
                selling_price = $6,
                image_url = $7,
                updated_at = NOW()
             WHERE id = $8
             AND is_active = TRUE
             RETURNING *`,
            [
                data.sku,
                data.name,
                data.category_id,
                data.unit,
                data.cost_price,
                data.selling_price,
                data.image_url || null,
                id
            ]
        );

        const updatedCommodity = updateResult.rows[0];

        // Simpan riwayat jika harga berubah
        if (priceChanged) {
            await client.query(
                `INSERT INTO price_histories (
                    commodity_id,
                    cost_price,
                    selling_price,
                    changed_by,
                    changed_by_name,
                    effective_at
                )
                VALUES ($1, $2, $3, $4, $5, NOW())`,
                [
                    id,
                    data.cost_price,
                    data.selling_price,
                    user.id,
                    user.name
                ]
            );
        }

        await client.query("COMMIT");

        return updatedCommodity;

    } catch (error) {
        await client.query("ROLLBACK");
        throw error;

    } finally {
        client.release();
    }
}

// ==========================================
// MENONAKTIFKAN BARANG
// ==========================================
export async function deactivateCommodity(id: string) {
    const result = await db.query(
        `UPDATE commodities
         SET
            is_active = FALSE,
            updated_at = NOW()
         WHERE id = $1
         AND is_active = TRUE
         RETURNING *`,
        [id]
    );

    return result.rows[0];
}

export default {
    getAllCommodities,
    getCommoditiesByIds,
    getCommodityById,
    createCommodity,
    updateCommodity,
    deactivateCommodity
};
