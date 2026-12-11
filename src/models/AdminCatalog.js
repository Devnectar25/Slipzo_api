import { v4 as uuidv4 } from 'uuid';
import { query, queryOne, insert, isPostgres } from '../config/database.js';
import { mirrorLegacyProduct } from './CatalogV2.js';

// The ready-made product catalog, one table per shop category (the category a shop picks when its account is made).
// This is what shops browse and add from (models/Catalog.js), so the admin edits these same tables.
export const CATALOG_TYPES = {
    small_business: { table: 'small_business', bucket: 'small_business', prefix: 'SB-' },
    kirana_grocery: { table: 'kirana_store', bucket: 'kirana_store', prefix: 'KG-' },
    clothing_garments: { table: 'clothing_garments', bucket: 'clothing_garments', prefix: 'CG-' },
    hotel_food: { table: 'hotel_food', bucket: 'hotel_food', prefix: 'HOTEL-' }
};

// only the columns every one of the four tables has (the same ones the shops' catalog reads)
const COLUMNS = 'id, name, price, category, image_url, description, is_available, barcode, barcode_type, created_at, updated_at';

const bool = (v) => (isPostgres() ? Boolean(v) : (v ? 1 : 0));
let deletedColumnMigration;

const ensureDeletedColumns = () => {
    if (!deletedColumnMigration) {
        deletedColumnMigration = (async () => {
            for (const table of new Set(Object.values(CATALOG_TYPES).map(({ table }) => table))) {
                if (isPostgres()) {
                    await query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS deleted_at TEXT`);
                    continue;
                }
                try {
                    await query(`ALTER TABLE ${table} ADD COLUMN deleted_at TEXT`);
                } catch (err) {
                    if (!/duplicate column/i.test(err?.message || '')) throw err;
                }
            }
        })().catch((err) => {
            deletedColumnMigration = null;
            throw err;
        });
    }
    return deletedColumnMigration;
};

const row = (r, type) => ({
    id: r.id,
    name: r.name,
    price: Number(r.price) || 0,
    category: r.category || 'General',
    image_url: r.image_url || '',
    description: r.description || '',
    is_available: !(r.is_available === false || r.is_available === 0 || r.is_available === '0'),
    barcode: r.barcode || '',
    barcode_type: r.barcode_type || 'INTERNAL',
    business_type: type,
    created_at: r.created_at,
    updated_at: r.updated_at
});

const fail = (status, message) => Object.assign(new Error(message), { statusCode: status });

export default class AdminCatalog {
    static config(type) {
        const cfg = CATALOG_TYPES[type];
        if (!cfg) throw fail(400, 'Unknown shop category');
        return cfg;
    }

    /** number of products in each category, for the tabs */
    static async counts() {
        await ensureDeletedColumns();
        const out = {};
        for (const [type, { table }] of Object.entries(CATALOG_TYPES)) {
            const r = await queryOne(`SELECT COUNT(*) AS total FROM ${table} WHERE deleted_at IS NULL`).catch(() => null);
            out[type] = Number(r?.total || r?.count || 0);
        }
        return out;
    }

    static async list(type, { search = '', category = 'all', status = 'all', page = 1, limit = 50 } = {}) {
        await ensureDeletedColumns();
        const { table } = AdminCatalog.config(type);
        let where = ' WHERE deleted_at IS NULL';
        const params = [];
        if (search.trim()) {
            where += ' AND (LOWER(name) LIKE LOWER(?) OR LOWER(category) LIKE LOWER(?) OR LOWER(barcode) LIKE LOWER(?))';
            const q = `%${search.trim()}%`;
            params.push(q, q, q);
        }
        if (category && category !== 'all') {
            where += ' AND LOWER(category) = LOWER(?)';
            params.push(category.trim());
        }
        if (status === 'active') where += ' AND (is_available IS NOT FALSE)';
        if (status === 'inactive') where += ' AND (is_available IS FALSE)';

        const total = Number((await queryOne(`SELECT COUNT(*) AS total FROM ${table}${where}`, params))?.total || 0);
        const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200);
        const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
        const rows = await query(
            `SELECT ${COLUMNS} FROM ${table}${where} ORDER BY created_at DESC LIMIT ${safeLimit} OFFSET ${(safePage - 1) * safeLimit}`,
            params
        );
        const cats = await query(`SELECT DISTINCT category FROM ${table} WHERE category IS NOT NULL AND deleted_at IS NULL ORDER BY category`).catch(() => []);
        return {
            items: (rows || []).map((r) => row(r, type)),
            total,
            page: safePage,
            limit: safeLimit,
            totalPages: Math.ceil(total / safeLimit) || 1,
            categories: (cats || []).map((c) => c.category).filter(Boolean)
        };
    }

    static async find(type, id) {
        await ensureDeletedColumns();
        const { table } = AdminCatalog.config(type);
        const r = await queryOne(`SELECT ${COLUMNS} FROM ${table} WHERE id = ? AND deleted_at IS NULL`, [id]);
        return r ? row(r, type) : null;
    }

    static async nextBarcode(type) {
        const { table, prefix } = AdminCatalog.config(type);
        for (let i = 0; i < 20; i++) {
            const code = `${prefix}${String(Date.now() + i).slice(-8)}`;
            const taken = await queryOne(`SELECT id FROM ${table} WHERE barcode = ?`, [code]);
            if (!taken) return code;
        }
        return `${prefix}${uuidv4().slice(0, 8).toUpperCase()}`;
    }

    static async create(type, data) {
        const { table } = AdminCatalog.config(type);
        const same = await queryOne(`SELECT id FROM ${table} WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))`, [data.name]);
        if (same) throw fail(400, `Item with name "${data.name}" already exists in this category.`);
        let barcode = (data.barcode || '').trim();
        if (barcode) {
            const taken = await queryOne(`SELECT id FROM ${table} WHERE barcode = ?`, [barcode]);
            if (taken) throw fail(400, `Barcode "${barcode}" is already assigned to another item.`);
        } else {
            barcode = await AdminCatalog.nextBarcode(type);
        }
        const now = new Date().toISOString();
        const item = {
            id: uuidv4(),
            name: data.name,
            price: data.price,
            category: data.category || 'General',
            image_url: data.image_url || '',
            description: data.description || '',
            is_available: bool(data.is_available !== false),
            barcode,
            barcode_type: (data.barcode_type || (data.barcode ? 'EAN' : 'INTERNAL')).toUpperCase(),
            business_type: type,
            created_at: now,
            updated_at: now
        };
        await insert(table, item);
        await mirrorLegacyProduct(table, item.id); // keeps the dynamic catalog's copy in step
        return AdminCatalog.find(type, item.id);
    }

    static async update(type, id, data) {
        const { table } = AdminCatalog.config(type);
        const existing = await AdminCatalog.find(type, id);
        if (!existing) return null;
        if (data.name !== undefined) {
            const same = await queryOne(`SELECT id FROM ${table} WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND id <> ?`, [data.name, id]);
            if (same) throw fail(400, `Item with name "${data.name}" already exists in this category.`);
        }
        if (data.barcode) {
            const taken = await queryOne(`SELECT id FROM ${table} WHERE barcode = ? AND id <> ?`, [data.barcode, id]);
            if (taken) throw fail(400, `Barcode "${data.barcode}" is already assigned to another item.`);
        }
        const set = {};
        for (const k of ['name', 'price', 'category', 'image_url', 'description', 'barcode', 'barcode_type']) {
            if (data[k] !== undefined) set[k] = data[k];
        }
        if (data.is_available !== undefined) set.is_available = bool(data.is_available);
        set.updated_at = new Date().toISOString();
        const keys = Object.keys(set);
        await query(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => set[k]), id]);
        await mirrorLegacyProduct(table, id);
        return AdminCatalog.find(type, id);
    }

    /**
     * Shops that already added the product keep it (their menu and past bills point at this row), so it is only hidden
     * from the catalog then; otherwise it is deleted.
     */
    static async remove(type, id) {
        const { table } = AdminCatalog.config(type);
        const existing = await AdminCatalog.find(type, id);
        if (!existing) return { deleted: false };
        const ref = await queryOne('SELECT COUNT(*) AS cnt FROM user_menu_items WHERE menu_item_id = ?', [id]);
        const shopsUsing = Number(ref?.cnt || ref?.count || 0);
        if (shopsUsing > 0) {
            const now = new Date().toISOString();
            await query(`UPDATE ${table} SET is_available = ?, deleted_at = ?, updated_at = ? WHERE id = ?`, [bool(false), now, now, id]);
            await mirrorLegacyProduct(table, id);
            return { deleted: true, softDeleted: true, shopsUsing };
        }
        await query(`DELETE FROM ${table} WHERE id = ?`, [id]);
        await mirrorLegacyProduct(table, id);
        return { deleted: true, softDeleted: false, shopsUsing: 0 };
    }
}
