import { v4 as uuidv4 } from 'uuid';
import crypto from 'crypto';
import { query, queryOne, insert } from '../config/database.js';

// Plan C branches (migration 2026_12_plans_002_branches). A branch is a shop of its own: it gets its own account
// (users row) and its own shop row, so everything kept per account (menu, stock, bills, khata, templates, staff, bill
// numbers) is separate without any change to those features. Only the main owner opens a branch: the account has no
// usable password and is reached through the owner's sign-in (middleware/auth.js, header X-Billqt-Branch).

const BRANCH_EMAIL_DOMAIN = 'branch.billqt.invalid';

let readyCache = { at: 0, ok: false };
/** shop_branches exists (checked once a minute) */
export async function branchesReady() {
    if (Date.now() - readyCache.at < 60_000) return readyCache.ok;
    let ok = false;
    try {
        ok = Boolean(await queryOne("SELECT version FROM schema_migrations WHERE version = '2026_12_plans_002_branches'"));
    } catch (_) {
        ok = false;
    }
    readyCache = { at: Date.now(), ok };
    return ok;
}

// who owns a branch account (cached: asked on every request of a branch)
const ownerCache = new Map();
const OWNER_TTL = 60_000;

const row = (r) => ({
    id: r.id,
    owner_user_id: r.owner_user_id,
    branch_user_id: r.branch_user_id,
    name: r.name,
    status: r.status || 'active',
    sort_order: Number(r.sort_order) || 0,
    created_at: r.created_at
});

export default class Branch {
    static async listForOwner(ownerId) {
        if (!(await branchesReady())) return [];
        const rows = (await query(
            "SELECT * FROM shop_branches WHERE owner_user_id = ? AND status = 'active' ORDER BY sort_order, created_at",
            [ownerId]
        )) || [];
        return rows.map(row);
    }

    static async findForOwner(ownerId, id) {
        if (!(await branchesReady())) return null;
        const r = await queryOne("SELECT * FROM shop_branches WHERE id = ? AND owner_user_id = ? AND status = 'active'", [id, ownerId]);
        return r ? row(r) : null;
    }

    /** the main owner of a branch account, or null when the account is not a branch */
    static async ownerOf(userId) {
        if (!userId) return null;
        const hit = ownerCache.get(String(userId));
        if (hit && Date.now() - hit.at < OWNER_TTL) return hit.owner;
        let owner = null;
        if (await branchesReady()) {
            const r = await queryOne('SELECT owner_user_id FROM shop_branches WHERE branch_user_id = ?', [userId]).catch(() => null);
            owner = r?.owner_user_id || null;
        }
        ownerCache.set(String(userId), { at: Date.now(), owner });
        return owner;
    }

    /**
     * A new branch: its account and its shop (a copy of the main shop's settings: shop type, GST, bill format, UPI...,
     * with the branch's own name, address and phone, and bill numbers of its own).
     */
    static async create(ownerId, { name, address = '', phone = '' }) {
        const owner = await queryOne('SELECT * FROM users WHERE id = ?', [ownerId]);
        if (!owner) throw Object.assign(new Error('Account not found'), { statusCode: 404 });
        const mainShop = await queryOne('SELECT * FROM shops WHERE user_id = ?', [ownerId]);
        if (!mainShop) throw Object.assign(new Error('Please finish your shop profile before adding a branch.'), { statusCode: 400 });

        const id = uuidv4();
        const branchUserId = uuidv4();
        // an address nobody can receive mail at, and a password nobody knows: the branch is opened only by its owner
        await insert('users', {
            id: branchUserId,
            email: `branch-${branchUserId}@${BRANCH_EMAIL_DOMAIN}`,
            password: `!branch:${crypto.randomBytes(24).toString('hex')}`,
            name: `${owner.name || 'Owner'} · ${name}`,
            onboarding_reward_claimed: 2
        });

        const count = Number((await query('SELECT COUNT(*) AS n FROM shop_branches WHERE owner_user_id = ?', [ownerId]))?.[0]?.n || 0);
        const shop = { ...mainShop };
        for (const k of ['id', 'user_id', 'created_at', 'updated_at', 'invoice_sequence', 'default_template_id']) delete shop[k];
        await insert('shops', {
            ...shop,
            id: uuidv4(),
            user_id: branchUserId,
            name: `${mainShop.name || owner.name || 'Shop'} - ${name}`,
            address: address || mainShop.address || '',
            phone: phone || mainShop.phone || '',
            // bill numbers of its own, that never look like the main shop's (KG -> KG-B1, KG-B2, ...)
            ...(Object.prototype.hasOwnProperty.call(mainShop, 'invoice_prefix') ? { invoice_prefix: `${mainShop.invoice_prefix || 'SLP'}-B${count + 1}` } : {})
        });

        await insert('shop_branches', {
            id,
            owner_user_id: ownerId,
            branch_user_id: branchUserId,
            name,
            status: 'active',
            sort_order: count + 1
        });
        ownerCache.delete(branchUserId);
        return Branch.findForOwner(ownerId, id);
    }

    static async rename(ownerId, id, name) {
        const b = await Branch.findForOwner(ownerId, id);
        if (!b) return null;
        await query('UPDATE shop_branches SET name = ? WHERE id = ?', [name, id]);
        return Branch.findForOwner(ownerId, id);
    }
}
