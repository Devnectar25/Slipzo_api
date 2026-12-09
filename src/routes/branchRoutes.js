import express from 'express';
import { authMiddleware } from '../middleware/auth.js';
import Branch, { branchesReady } from '../models/Branch.js';
import Bill from '../models/Bill.js';
import { queryOne } from '../config/database.js';
import { getEntitlements, planYearMonths, monthBounds, addMonths, currentMonthKey, todayStart } from '../utils/planEntitlements.js';

// Plan C branches, for the main owner only (/api/branches is never switched into a branch, middleware/auth.js).
//   GET  /api/branches                 the main shop and its branches
//   POST /api/branches                 { name, address, phone } a new branch
//   PUT  /api/branches/:id             { name } rename
//   GET  /api/branches/analytics?range=today|month|3m|6m|year   every branch's sales side by side, and the total

const router = express.Router();
router.use(authMiddleware);

const MAX_BRANCHES = 20;
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} .,&'()\-/#]*$/u;
const branchNameProblem = (name) => {
    if (!name) return 'Please enter the branch name.';
    if (name.length < 2) return 'The branch name must have at least 2 characters.';
    if (name.length > 40) return 'Keep the branch name within 40 characters.';
    if (!NAME_RE.test(name)) return 'Use letters, numbers, spaces and . , & \' ( ) - / # only in the branch name.';
    return null;
};
// "+91 98765 43210", "098765 43210", "9876543210" -> "9876543210"
const cleanMobile = (v) => {
    let d = String(v ?? '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    return d;
};

/** the owner may manage branches: signed in as themself (not staff) with a plan that has multi-branch */
const ownerWithBranches = async (req, res) => {
    if (req.staffOf) {
        res.status(403).json({ detail: 'Only the shop owner can manage branches.' });
        return null;
    }
    const ent = await getEntitlements(req.user.id);
    if (ent.branch_of) {
        res.status(403).json({ detail: 'Branches are managed from the main shop.' });
        return null;
    }
    if (!ent.multi_branch || ent.needs_plan) {
        res.status(403).json({ code: 'PLAN_FEATURE', feature: 'multi_branch', detail: 'Branches are part of Plan C. Upgrade your plan to add branches.' });
        return null;
    }
    if (!(await branchesReady())) {
        res.status(409).json({ detail: 'Branches are not set up on the server yet. Run `npm run plans:migrate` on the API.' });
        return null;
    }
    return ent;
};

const shopOf = (userId) => queryOne('SELECT name, address, phone FROM shops WHERE user_id = ?', [userId]).catch(() => null);

router.get('/', async (req, res, next) => {
    try {
        const ent = await ownerWithBranches(req, res);
        if (!ent) return;
        const [mainShop, branches] = await Promise.all([shopOf(req.user.id), Branch.listForOwner(req.user.id)]);
        const withShops = await Promise.all(branches.map(async (b) => ({ ...b, shop: await shopOf(b.branch_user_id) })));
        res.json({
            main: { id: 'main', name: mainShop?.name || 'Main shop', shop: mainShop },
            branches: withShops.map(({ branch_user_id, owner_user_id, ...b }) => b),
            max: MAX_BRANCHES
        });
    } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
    try {
        const ent = await ownerWithBranches(req, res);
        if (!ent) return;
        const name = String(req.body?.name ?? '').trim().replace(/\s+/g, ' ');
        const nameProblem = branchNameProblem(name);
        if (nameProblem) return res.status(400).json({ detail: nameProblem, field: 'name' });
        const address = String(req.body?.address ?? '').trim();
        if (address.length < 10) return res.status(400).json({ detail: 'Please enter the branch\'s full address (at least 10 characters).', field: 'address' });
        if (address.length > 200) return res.status(400).json({ detail: 'Keep the address within 200 characters.', field: 'address' });
        const phone = cleanMobile(req.body?.phone);
        if (!/^[6-9]\d{9}$/.test(phone) || /^(\d)\1{9}$/.test(phone)) {
            return res.status(400).json({ detail: 'Please enter a valid 10-digit mobile number.', field: 'phone' });
        }
        const existing = await Branch.listForOwner(req.user.id);
        if (existing.length >= MAX_BRANCHES) return res.status(400).json({ detail: `You can have up to ${MAX_BRANCHES} branches.` });
        const mainShop = await shopOf(req.user.id);
        const taken = ['main', 'main shop', mainShop?.name || '', ...existing.map((b) => b.name)].map((x) => String(x).trim().toLowerCase());
        if (taken.includes(name.toLowerCase())) return res.status(400).json({ detail: 'You already have a branch with this name.', field: 'name' });
        const branch = await Branch.create(req.user.id, { name, address, phone });
        res.status(201).json({ id: branch.id, name: branch.name, created_at: branch.created_at });
    } catch (err) { next(err); }
});

router.put('/:id', async (req, res, next) => {
    try {
        const ent = await ownerWithBranches(req, res);
        if (!ent) return;
        const name = String(req.body?.name ?? '').trim().replace(/\s+/g, ' ');
        const nameProblem = branchNameProblem(name);
        if (nameProblem) return res.status(400).json({ detail: nameProblem, field: 'name' });
        const others = (await Branch.listForOwner(req.user.id)).filter((b) => b.id !== req.params.id);
        if (['main', 'main shop', ...others.map((b) => b.name)].map((x) => x.toLowerCase()).includes(name.toLowerCase())) {
            return res.status(400).json({ detail: 'You already have a branch with this name.', field: 'name' });
        }
        const b = await Branch.rename(req.user.id, req.params.id, name);
        if (!b) return res.status(404).json({ detail: 'Branch not found' });
        res.json({ id: b.id, name: b.name });
    } catch (err) { next(err); }
});

router.get('/analytics', async (req, res, next) => {
    try {
        const ent = await ownerWithBranches(req, res);
        if (!ent) return;
        const range = ['today', 'month', '3m', '6m', 'year'].includes(String(req.query.range)) ? String(req.query.range) : 'month';
        const current = currentMonthKey();
        let months = [];
        let start;
        if (range === 'today') start = todayStart();
        else if (range === 'month') { months = [current]; start = monthBounds(current).start; }
        else if (range === 'year') {
            months = planYearMonths(ent);
            start = ent.period_start ? new Date(ent.period_start) : monthBounds(months[0]).start;
        } else {
            const n = range === '3m' ? 3 : 6;
            months = Array.from({ length: n }, (_, i) => addMonths(current, i - (n - 1)));
            start = monthBounds(months[0]).start;
        }
        const end = new Date(Date.now() + 60 * 1000);

        const [mainShop, branches] = await Promise.all([shopOf(req.user.id), Branch.listForOwner(req.user.id)]);
        const accounts = [
            { id: 'main', name: mainShop?.name || 'Main shop', userId: req.user.id, main: true },
            ...branches.map((b) => ({ id: b.id, name: b.name, userId: b.branch_user_id, main: false }))
        ];
        const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
        const IST = 330 * 60 * 1000;
        const monthOf = (at) => new Date(new Date(at).getTime() + IST).toISOString().slice(0, 7);

        const rows = await Promise.all(accounts.map(async (a) => {
            const d = await Bill.getDayAnalytics(a.userId, start.toISOString(), end.toISOString(), { includeItems: false });
            const byMonth = Object.fromEntries(months.map((k) => [k, 0]));
            for (const b of d.bills || []) {
                const k = monthOf(b.created_at);
                if (k in byMonth) byMonth[k] += Number(b.total || 0);
            }
            return {
                id: a.id,
                name: a.name,
                main: a.main,
                sales: d.total_sales,
                bills: d.bill_count,
                avg_bill: d.avg_bill,
                payment_modes: d.payment_modes,
                months: Object.fromEntries(Object.entries(byMonth).map(([k, v]) => [k, r2(v)]))
            };
        }));
        const total = {
            sales: r2(rows.reduce((a, r) => a + r.sales, 0)),
            bills: rows.reduce((a, r) => a + r.bills, 0)
        };
        total.avg_bill = total.bills ? r2(total.sales / total.bills) : 0;
        const modes = new Map();
        for (const r of rows) for (const m of r.payment_modes || []) {
            const x = modes.get(m.mode) || { mode: m.mode, count: 0, total: 0 };
            x.count += m.count; x.total += m.total;
            modes.set(m.mode, x);
        }
        res.json({
            range,
            from: start.toISOString(),
            to: end.toISOString(),
            months,
            total: { ...total, payment_modes: [...modes.values()].map((m) => ({ ...m, total: r2(m.total) })).sort((a, b) => b.total - a.total) },
            month_totals: Object.fromEntries(months.map((k) => [k, r2(rows.reduce((a, r) => a + (r.months[k] || 0), 0))])),
            branches: rows.map(({ payment_modes, ...r }) => ({ ...r, share: total.sales > 0 ? Math.round((r.sales / total.sales) * 1000) / 10 : 0 }))
        });
    } catch (err) { next(err); }
});

export default router;
