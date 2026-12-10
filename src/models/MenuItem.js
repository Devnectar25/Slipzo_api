import { v4 as uuidv4 } from 'uuid';
import { query, queryOne, insert, update, isPostgres } from '../config/database.js';

// Deleted master items keep their row (shops that already added one still read its name and price), marked with
// deleted_at so they leave the admin catalog and can never be added again.
let deletedColumn = null;
const ensureDeletedColumn = () => {
    if (!deletedColumn) {
        deletedColumn = (isPostgres()
            ? query('ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS deleted_at TEXT')
            : query('ALTER TABLE menu_items ADD COLUMN deleted_at TEXT').catch((err) => {
                if (!/duplicate column/i.test(err?.message || '')) throw err;
            })
        ).catch((err) => { deletedColumn = null; throw err; });
    }
    return deletedColumn;
};

export default class MenuItem {
    constructor(data) {
        this.id = data.id || uuidv4();
        this.user_id = data.user_id;
        this.name = data.name;
        this.price = Number(data.price || 0);
        this.category = data.category || 'General';
        this.image_url = data.image_url || '';
        this.description = data.description || '';
        this.is_available = data.is_available !== undefined ? Boolean(data.is_available) : true;
        this.barcode = data.barcode || '';
        this.barcode_type = data.barcode_type || 'INTERNAL';
        this.business_type = data.business_type || 'small_business';
        this.created_at = data.created_at;
        this.updated_at = data.updated_at;
        // Optional user assignment metadata when queried via catalog
        this.is_added = data.is_added !== undefined ? Boolean(data.is_added) : false;
        this.user_menu_item_id = data.user_menu_item_id || null;
        this.user_price = data.user_price !== undefined && data.user_price !== null ? Number(data.user_price) : null;
    }

    /**
     * Generate next safe, collision-free internal BillQT barcode (e.g., 'SLP-000051')
     */
    static async generateNextBarcode() {
        const rows = await query(`
            SELECT barcode 
            FROM menu_items 
            WHERE barcode LIKE 'SLP-%'
            ORDER BY barcode DESC
            LIMIT 500
        `);

        let maxNum = 0;
        for (const row of (rows || [])) {
            const match = String(row.barcode || '').match(/^SLP-(\d+)$/i);
            if (match) {
                const num = parseInt(match[1], 10);
                if (!isNaN(num) && num > maxNum) {
                    maxNum = num;
                }
            }
        }

        let nextNum = maxNum + 1;
        let candidate = `SLP-${String(nextNum).padStart(6, '0')}`;

        // Guard against any possible collision
        let attempts = 0;
        let existing = await queryOne('SELECT id FROM menu_items WHERE barcode = ?', [candidate]);
        while (existing && attempts < 100) {
            attempts++;
            nextNum++;
            candidate = `SLP-${String(nextNum).padStart(6, '0')}`;
            existing = await queryOne('SELECT id FROM menu_items WHERE barcode = ?', [candidate]);
        }

        return candidate;
    }

    /**
     * Fetch the Available Master Catalog for a specific user
     * Marks items as `is_added: true` if already in the user's personal menu
     */
    static async findCatalogForUser(userId, search = '', category = 'all', businessType = '') {
        let sql = `
            SELECT 
                mi.id,
                mi.name,
                mi.price,
                mi.category,
                mi.image_url,
                mi.description,
                mi.is_available,
                mi.barcode,
                mi.barcode_type,
                mi.business_type,
                mi.created_at,
                mi.updated_at,
                umi.id as user_menu_item_id,
                umi.custom_price as user_price,
                CASE WHEN umi.id IS NOT NULL THEN true ELSE false END as is_added
            FROM menu_items mi
            LEFT JOIN user_menu_items umi 
                ON mi.id = umi.menu_item_id AND umi.user_id = ?
            WHERE (mi.is_available IS NOT FALSE) AND mi.user_id IS NULL
        `;
        const params = [userId];

        if (businessType && businessType !== 'all' && businessType !== 'All') {
            sql += ` AND LOWER(mi.business_type) = LOWER(?)`;
            params.push(businessType.trim());
        }

        if (search && search.trim()) {
            sql += ` AND (LOWER(mi.name) LIKE LOWER(?) OR LOWER(mi.barcode) LIKE LOWER(?))`;
            params.push(`%${search.trim()}%`, `%${search.trim()}%`);
        }

        if (category && category !== 'all' && category !== 'All') {
            sql += ` AND LOWER(mi.category) = LOWER(?)`;
            params.push(category.trim());
        }

        sql += ` ORDER BY mi.name ASC`;

        const rows = await query(sql, params);
        return (rows || []).map(r => new MenuItem(r));
    }

    /**
     * Admin view: Fetch all master menu items (including inactive)
     */
    static async findAllAdmin({ search = '', category = 'all', page = 1, limit = 100 } = {}) {
        await ensureDeletedColumn();
        let whereClause = ` WHERE deleted_at IS NULL AND user_id IS NULL`;
        const params = [];

        if (search && search.trim()) {
            whereClause += ` AND (LOWER(name) LIKE LOWER(?) OR LOWER(category) LIKE LOWER(?) OR LOWER(barcode) LIKE LOWER(?))`;
            params.push(`%${search.trim()}%`, `%${search.trim()}%`, `%${search.trim()}%`);
        }

        if (category && category !== 'all' && category !== 'All') {
            whereClause += ` AND LOWER(category) = LOWER(?)`;
            params.push(category.trim());
        }

        const countSql = `SELECT COUNT(*) as total FROM menu_items` + whereClause;
        const countRes = await queryOne(countSql, params);
        const total = countRes ? (countRes.total || countRes.count || 0) : 0;

        const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
        const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 100, 1), 200);
        const offset = (safePage - 1) * safeLimit;
        const dataSql = `SELECT * FROM menu_items` + whereClause + ` ORDER BY created_at DESC LIMIT ${safeLimit} OFFSET ${offset}`;
        const rows = await query(dataSql, params);

        return {
            items: (rows || []).map(r => new MenuItem(r)),
            total: Number(total),
            page: safePage,
            limit: safeLimit,
            totalPages: Math.ceil(total / safeLimit) || 1
        };
    }

    static async findById(id) {
        const sql = `SELECT * FROM menu_items WHERE id = ?`;
        const data = await queryOne(sql, [id]);
        return data ? new MenuItem(data) : null;
    }

    static async findByBarcode(barcode) {
        if (!barcode || !String(barcode).trim()) return null;
        const clean = String(barcode).trim();
        await ensureDeletedColumn();
        const sql = `SELECT * FROM menu_items WHERE LOWER(barcode) = LOWER(?) AND deleted_at IS NULL`;
        const data = await queryOne(sql, [clean]);
        return data ? new MenuItem(data) : null;
    }

    static async createMaster(itemData) {
        const name = (itemData.name || '').trim();
        const price = Math.max(0, parseFloat(itemData.price) || 0);
        const category = (itemData.category || 'General').trim();
        const imageUrl = itemData.image_url || '';
        const description = (itemData.description || '').trim();
        const isAvailable = itemData.is_available !== undefined ? Boolean(itemData.is_available) : true;
        const now = new Date().toISOString();

        const existingName = await queryOne('SELECT id FROM menu_items WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))', [name]);
        if (existingName) {
            const err = new Error(`Item with name "${name}" already exists.`);
            err.statusCode = 400;
            throw err;
        }

        let barcode = (itemData.barcode || '').trim();
        let barcodeType = (itemData.barcode_type || 'INTERNAL').trim().toUpperCase();

        if (barcode) {
            const existingBarcode = await queryOne('SELECT id FROM menu_items WHERE barcode = ?', [barcode]);
            if (existingBarcode) {
                const err = new Error(`Barcode "${barcode}" is already assigned to another item.`);
                err.statusCode = 400;
                throw err;
            }
        } else {
            barcode = await MenuItem.generateNextBarcode();
            barcodeType = 'INTERNAL';
        }

        const newItem = {
            id: uuidv4(),
            user_id: null,
            name,
            price,
            category,
            image_url: imageUrl,
            description,
            is_available: isAvailable,
            barcode,
            barcode_type: barcodeType,
            created_at: now,
            updated_at: now
        };

        await insert('menu_items', newItem);
        return await MenuItem.findById(newItem.id);
    }

    static async updateMaster(id, updates) {
        const existing = await MenuItem.findById(id);
        if (!existing) return null;

        const updatedData = {};
        if (updates.name !== undefined && updates.name.trim()) {
            updatedData.name = updates.name.trim();
        }
        if (updates.price !== undefined) {
            updatedData.price = Math.max(0, parseFloat(updates.price) || 0);
        }
        if (updates.category !== undefined) {
            updatedData.category = updates.category.trim() || 'General';
        }
        if (updates.image_url !== undefined) {
            updatedData.image_url = updates.image_url;
        }
        if (updates.description !== undefined) {
            updatedData.description = updates.description.trim();
        }
        if (updates.is_available !== undefined) {
            updatedData.is_available = Boolean(updates.is_available);
        }
        if (updates.barcode !== undefined && updates.barcode.trim()) {
            const cleanBarcode = updates.barcode.trim();
            if (cleanBarcode !== existing.barcode) {
                const barcodeCheck = await queryOne('SELECT id FROM menu_items WHERE barcode = ? AND id != ?', [cleanBarcode, id]);
                if (barcodeCheck) {
                    const err = new Error(`Barcode "${cleanBarcode}" is already assigned to another item.`);
                    err.statusCode = 400;
                    throw err;
                }
                updatedData.barcode = cleanBarcode;
                if (updates.barcode_type) {
                    updatedData.barcode_type = updates.barcode_type.trim().toUpperCase();
                }
            }
        }
        updatedData.updated_at = new Date().toISOString();

        if (Object.keys(updatedData).length === 0) {
            return existing;
        }

        await update('menu_items', updatedData, 'id = ?', [id]);
        return await MenuItem.findById(id);
    }

    static async deleteMaster(id) {
        // Never allow master catalog delete to touch a shop owner's private custom item
        const existing = await queryOne('SELECT id, user_id FROM menu_items WHERE id = ?', [id]);
        if (!existing || existing.user_id) {
            return { deleted: false, softDeleted: false };
        }

        // Safe check: If any user has this in user_menu_items, soft-deactivate instead of hard deleting
        const refCheck = await queryOne('SELECT count(*) as cnt FROM user_menu_items WHERE menu_item_id = ?', [id]);
        const refCount = refCheck ? (refCheck.cnt || refCheck.count || 0) : 0;

        if (Number(refCount) > 0) {
            // Shops already use it: hide it everywhere new (admin list, catalog, barcode lookup) but keep the row
            await ensureDeletedColumn();
            const now = new Date().toISOString();
            const res = await query('UPDATE menu_items SET is_available = ?, deleted_at = ?, updated_at = ? WHERE id = ?', [isPostgres() ? false : 0, now, now, id]);
            const changed = res ? (res.affectedRows || res.changes || res.rowCount || 0) : 0;
            return { deleted: changed > 0, softDeleted: true, shopsUsing: Number(refCount) };
        }

        const result = await query('DELETE FROM menu_items WHERE id = ?', [id]);
        const affected = result ? (result.affectedRows || result.changes || 0) : 0;
        return { deleted: affected > 0, softDeleted: false };
    }
}

