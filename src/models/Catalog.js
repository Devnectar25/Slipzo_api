import { query, queryOne } from '../config/database.js';
import { catalogV2Enabled } from '../config/catalogV2.js';
import * as CatalogV2 from './CatalogV2.js';

export default class Catalog {
    /**
     * Map business_type to database table name
     */
    static getTableName(businessType) {
        const type = String(businessType || '').toLowerCase().trim();
        switch (type) {
            case 'kirana_grocery':
            case 'kirana':
            case 'grocery':
                return 'kirana_store';
            case 'clothing_garments':
            case 'clothing':
            case 'garments':
                return 'clothing_garments';
            case 'hotel_food':
            case 'hotel':
            case 'restaurant':
                return 'hotel_food';
            case 'small_business':
            default:
                return 'small_business';
        }
    }

    static getCanonicalBusinessType(businessType) {
        const type = String(businessType || '').toLowerCase().trim();
        switch (type) {
            case 'kirana_grocery':
            case 'kirana':
            case 'grocery':
                return 'kirana_grocery';
            case 'clothing_garments':
            case 'clothing':
            case 'garments':
                return 'clothing_garments';
            case 'hotel_food':
            case 'hotel':
            case 'restaurant':
                return 'hotel_food';
            case 'small_business':
            default:
                return 'small_business';
        }
    }

    /**
     * Fetch catalog for a specific business type and user
     */
    static async findCatalogForUser(userId, businessType = 'small_business', search = '', category = 'all') {
        // dynamic catalog: dedicated products of the shop type first, then the category's common ones
        if (await catalogV2Enabled()) return CatalogV2.catalogForShopType(userId, businessType, search, category);
        const canonicalType = this.getCanonicalBusinessType(businessType);
        const tableName = this.getTableName(canonicalType);

        let sql = `
            SELECT 
                cat.id,
                cat.name,
                cat.price,
                cat.category,
                cat.image_url,
                cat.description,
                cat.is_available,
                cat.barcode,
                cat.barcode_type,
                cat.barcode_active,
                cat.created_at,
                cat.updated_at,
                umi.id as user_menu_item_id,
                umi.custom_price as user_price,
                umi.barcode_active as user_barcode_active,
                CASE WHEN umi.id IS NOT NULL THEN true ELSE false END as is_added,
                ? as business_type
            FROM ${tableName} cat
            LEFT JOIN user_menu_items umi 
                ON cat.id = umi.menu_item_id AND umi.user_id = ?
            WHERE (cat.is_available IS NOT FALSE)
        `;
        const params = [canonicalType, userId];

        if (search && search.trim()) {
            sql += ` AND (LOWER(cat.name) LIKE LOWER(?) OR LOWER(cat.barcode) LIKE LOWER(?) OR LOWER(cat.category) LIKE LOWER(?))`;
            params.push(`%${search.trim()}%`, `%${search.trim()}%`, `%${search.trim()}%`);
        }

        if (category && category !== 'all' && category !== 'All') {
            sql += ` AND LOWER(cat.category) = LOWER(?)`;
            params.push(category.trim());
        }

        sql += ` ORDER BY cat.barcode ASC, cat.name ASC`;

        const isDefaultBActive = !(
            canonicalType === 'small_business' ||
            canonicalType === 'hotel_food'
        );

        // Newest products first: a batch added later (e.g. a new brand's range) comes before the older catalog.
        // Within a day's batch the barcode order is kept, so products added together stay together.
        const dayOf = (v) => {
            const d = v ? new Date(v) : null;
            return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : '';
        };
        const rows = [...((await query(sql, params)) || [])].sort((a, b) => {
            const da = dayOf(a.created_at);
            const db = dayOf(b.created_at);
            if (da !== db) return da < db ? 1 : -1;
            const ba = String(a.barcode || '');
            const bb = String(b.barcode || '');
            if (ba !== bb) return ba < bb ? -1 : 1;
            return String(a.name || '').localeCompare(String(b.name || ''));
        });
        return (rows || []).map(r => ({
            id: r.id,
            name: r.name,
            price: Number(r.price || 0),
            category: r.category || 'General',
            image_url: r.image_url || '',
            description: r.description || '',
            is_available: r.is_available !== undefined ? Boolean(r.is_available) : true,
            barcode: r.barcode || '',
            barcode_type: r.barcode_type || 'INTERNAL',
            barcode_active: r.user_barcode_active !== null && r.user_barcode_active !== undefined 
                ? Boolean(r.user_barcode_active) 
                : (r.barcode_active !== null && r.barcode_active !== undefined ? Boolean(r.barcode_active) : isDefaultBActive),
            is_added: Boolean(r.is_added),
            user_menu_item_id: r.user_menu_item_id || null,
            user_price: r.user_price !== undefined && r.user_price !== null ? Number(r.user_price) : null,
            business_type: canonicalType
        }));
    }

    /**
     * Search for a master item by barcode across all 4 catalog tables
     */
    // userId: menu_items also holds shops' own custom items; only the asking shop's (or shared ones) are matched
    static async findByBarcode(barcode, userId = null) {
        if (!barcode || !String(barcode).trim()) return null;
        if (await catalogV2Enabled()) return CatalogV2.findByBarcode(barcode, userId);
        const clean = String(barcode).trim();

        const tables = ['small_business', 'menu_items', 'clothing_garments', 'hotel_food', 'kirana_store'];
        for (const table of tables) {
            const own = table === 'menu_items'
            const sql = own
                ? 'SELECT * FROM menu_items WHERE LOWER(barcode) = LOWER(?) AND (user_id IS NULL OR user_id = ?) LIMIT 1'
                : `SELECT * FROM ${table} WHERE LOWER(barcode) = LOWER(?) LIMIT 1`;
            const row = await queryOne(sql, own ? [clean, userId] : [clean]);
            if (row) return row;
        }
        return null;
    }
}

