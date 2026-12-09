import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { authMiddleware } from '../middleware/auth.js';
import { query, queryOne } from '../config/database.js';
import { requirePlan } from '../utils/planEntitlements.js';

// The shop's other expenses (rent, electricity, transport...): every shop, the owner only. Kept on the shop's account
// (req.user.id), so each Plan C branch has its own (the owner works in a branch to see its expenses).
//   GET    /api/expenses?month=YYYY-MM           the month: every expense, totals by category and by day, last month
//   GET    /api/expenses/year?fy=2026            a financial year (Apr 2026 - Mar 2027): by month and category, with sales
//   POST   /api/expenses                         { category, amount, date, mode, note }
//   PUT    /api/expenses/:id                     the same fields
//   DELETE /api/expenses/:id

const router = express.Router();
router.use(authMiddleware);
router.use(requirePlan({ reads: true }));

export const EXPENSE_CATEGORIES = [
    'Rent', 'Electricity', 'Water', 'Gas / fuel', 'Salary & wages', 'Tea & food', 'Transport', 'Repairs & maintenance',
    'Packaging', 'Internet & phone', 'Marketing', 'Taxes & fees', 'Cleaning', 'Other'
];
const MODES = ['cash', 'upi', 'card', 'bank', 'cheque'];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const CATEGORY_RE = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} .,&'()\-/]*$/u;
const MAX_AMOUNT = 10000000; // ₹1 crore

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const IST = 330 * 60 * 1000;
const todayIst = () => new Date(Date.now() + IST).toISOString().slice(0, 10);
const thisMonth = () => todayIst().slice(0, 7);
const shift = (key, by) => {
    const [y, m] = key.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + by, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const daysIn = (key) => {
    const [y, m] = key.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const realDate = (d) => {
    if (!DATE_RE.test(d)) return false;
    const [y, m, day] = d.split('-').map(Number);
    const x = new Date(Date.UTC(y, m - 1, day));
    return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === day;
};
const row = (r) => ({
    id: r.id,
    category: r.category,
    amount: r2(r.amount),
    date: String(r.expense_date).slice(0, 10),
    mode: r.mode || 'cash',
    note: r.note || '',
    created_at: r.created_at
});

let readyCache = { at: 0, ok: false };
const ready = async () => {
    if (Date.now() - readyCache.at < 60_000) return readyCache.ok;
    let ok = false;
    try { ok = Boolean(await queryOne("SELECT version FROM schema_migrations WHERE version = '2026_12_shop_005_expenses'")); } catch (_) { ok = false; }
    readyCache = { at: Date.now(), ok };
    return ok;
};

/** the shop owner (not staff), with the table in place */
const owner = async (req, res) => {
    if (req.staffOf) {
        res.status(403).json({ detail: 'Only the shop owner can see and add expenses.' });
        return false;
    }
    if (!(await ready())) {
        res.status(409).json({ detail: 'Expenses are not set up on the server yet. Run `npm run plans:migrate` on the API.' });
        return false;
    }
    return true;
};

/** checked fields of an expense: { data } or { error, field } */
const input = (body) => {
    const category = String(body?.category ?? '').trim().replace(/\s+/g, ' ');
    if (!category) return { error: 'Please choose a category.', field: 'category' };
    if (category.length > 40) return { error: 'Keep the category within 40 characters.', field: 'category' };
    if (!CATEGORY_RE.test(category)) return { error: 'Use letters, numbers, spaces and . , & \' ( ) - / only in the category.', field: 'category' };
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount <= 0) return { error: 'Please enter an amount more than 0.', field: 'amount' };
    if (amount > MAX_AMOUNT) return { error: 'The amount can be at most ₹1,00,00,000.', field: 'amount' };
    if (Math.round(amount * 100) !== amount * 100) return { error: 'Use at most 2 decimals in the amount.', field: 'amount' };
    const date = String(body?.date ?? '').trim();
    if (!realDate(date)) return { error: 'Please choose the date of the expense.', field: 'date' };
    if (date > todayIst()) return { error: 'The date cannot be in the future.', field: 'date' };
    if (date < `${Number(todayIst().slice(0, 4)) - 3}-01-01`) return { error: 'The date is too far back (at most 3 years).', field: 'date' };
    const mode = MODES.includes(body?.mode) ? body.mode : 'cash';
    const note = String(body?.note ?? '').trim();
    if (note.length > 200) return { error: 'Keep the note within 200 characters.', field: 'note' };
    return { data: { category, amount: r2(amount), date, mode, note } };
};

const monthTotal = async (userId, key) => {
    const r = await queryOne(
        'SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS n FROM shop_expenses WHERE user_id = ? AND expense_date >= ? AND expense_date <= ?',
        [userId, `${key}-01`, `${key}-${String(daysIn(key)).padStart(2, '0')}`]
    );
    return { total: r2(r?.total), count: Number(r?.n) || 0 };
};

// ---------------------------------------------------------------- the month

router.get('/', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const current = thisMonth();
        const month = MONTH_RE.test(String(req.query.month || '')) && String(req.query.month) <= current ? String(req.query.month) : current;
        const rows = ((await query(
            'SELECT * FROM shop_expenses WHERE user_id = ? AND expense_date >= ? AND expense_date <= ? ORDER BY expense_date DESC, created_at DESC',
            [req.user.id, `${month}-01`, `${month}-${String(daysIn(month)).padStart(2, '0')}`]
        )) || []).map(row);
        const byCategory = new Map();
        const byDay = new Map();
        for (const e of rows) {
            byCategory.set(e.category, r2((byCategory.get(e.category) || 0) + e.amount));
            byDay.set(e.date, r2((byDay.get(e.date) || 0) + e.amount));
        }
        const total = r2(rows.reduce((a, e) => a + e.amount, 0));
        const last = await monthTotal(req.user.id, shift(month, -1));
        const used = ((await query('SELECT DISTINCT category FROM shop_expenses WHERE user_id = ?', [req.user.id])) || []).map((r) => r.category);
        res.json({
            month,
            today: todayIst(),
            expenses: rows,
            total,
            count: rows.length,
            by_category: [...byCategory.entries()].map(([category, amount]) => ({ category, amount, share: total ? Math.round((amount / total) * 1000) / 10 : 0 })).sort((a, b) => b.amount - a.amount),
            by_day: [...byDay.entries()].map(([date, amount]) => ({ date, amount })).sort((a, b) => a.date.localeCompare(b.date)),
            last_month: { month: shift(month, -1), ...last },
            months: Array.from({ length: 24 }, (_, i) => shift(current, -i)),
            categories: [...new Set([...EXPENSE_CATEGORIES, ...used])],
            modes: MODES
        });
    } catch (err) { next(err); }
});

// ---------------------------------------------------------------- a financial year (April to March)

router.get('/year', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const today = todayIst();
        const currentFy = Number(today.slice(5, 7)) >= 4 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1;
        const fy = Number.isInteger(Number(req.query.fy)) && Number(req.query.fy) <= currentFy && Number(req.query.fy) >= currentFy - 3 ? Number(req.query.fy) : currentFy;
        const months = Array.from({ length: 12 }, (_, i) => shift(`${fy}-04`, i));
        const from = `${fy}-04-01`;
        const to = `${fy + 1}-03-31`;
        const rows = (await query(
            'SELECT category, amount, expense_date FROM shop_expenses WHERE user_id = ? AND expense_date >= ? AND expense_date <= ?',
            [req.user.id, from, to]
        )) || [];
        // sales of the same months (the shop's bills), to show what is left after expenses
        const startIso = new Date(Date.UTC(fy, 3, 1) - IST).toISOString();
        const endIso = new Date(Date.UTC(fy + 1, 3, 1) - IST).toISOString();
        const bills = (await query(
            `SELECT total, created_at FROM saved_bills WHERE user_id = ? AND created_at >= ? AND created_at < ?
             UNION ALL
             SELECT total, created_at FROM print_bills WHERE user_id = ? AND created_at >= ? AND created_at < ?`,
            [req.user.id, startIso, endIso, req.user.id, startIso, endIso]
        ).catch(() => [])) || [];
        const byMonth = Object.fromEntries(months.map((m) => [m, { month: m, expenses: 0, count: 0, sales: 0, categories: {} }]));
        const byCategory = new Map();
        for (const r of rows) {
            const key = String(r.expense_date).slice(0, 7);
            const m = byMonth[key];
            if (!m) continue;
            const amount = Number(r.amount) || 0;
            m.expenses += amount;
            m.count += 1;
            m.categories[r.category] = (m.categories[r.category] || 0) + amount;
            byCategory.set(r.category, (byCategory.get(r.category) || 0) + amount);
        }
        for (const b of bills) {
            const key = new Date(new Date(b.created_at).getTime() + IST).toISOString().slice(0, 7);
            if (byMonth[key]) byMonth[key].sales += Number(b.total) || 0;
        }
        const list = months.map((m) => {
            const x = byMonth[m];
            return {
                month: m,
                expenses: r2(x.expenses),
                count: x.count,
                sales: r2(x.sales),
                left: r2(x.sales - x.expenses),
                future: m > thisMonth(),
                top_category: Object.entries(x.categories).sort((a, b) => b[1] - a[1])[0]?.[0] || null
            };
        });
        const total = r2(list.reduce((a, m) => a + m.expenses, 0));
        const sales = r2(list.reduce((a, m) => a + m.sales, 0));
        const passed = list.filter((m) => !m.future).length || 1;
        res.json({
            fy,
            label: `${fy}-${String(fy + 1).slice(2)}`,
            years: Array.from({ length: 4 }, (_, i) => currentFy - i),
            months: list,
            total,
            sales,
            left: r2(sales - total),
            average: r2(total / passed),
            by_category: [...byCategory.entries()].map(([category, amount]) => ({ category, amount: r2(amount), share: total ? Math.round((amount / total) * 1000) / 10 : 0 })).sort((a, b) => b.amount - a.amount)
        });
    } catch (err) { next(err); }
});

// ---------------------------------------------------------------- add, change, delete

router.post('/', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const v = input(req.body);
        if (v.error) return res.status(400).json({ detail: v.error, field: v.field });
        const id = uuidv4();
        await query(
            'INSERT INTO shop_expenses (id, user_id, category, amount, expense_date, mode, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [id, req.user.id, v.data.category, v.data.amount, v.data.date, v.data.mode, v.data.note, req.authUser?.id || req.user.id]
        );
        res.status(201).json(row(await queryOne('SELECT * FROM shop_expenses WHERE id = ?', [id])));
    } catch (err) { next(err); }
});

router.put('/:id', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const existing = await queryOne('SELECT * FROM shop_expenses WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
        if (!existing) return res.status(404).json({ detail: 'Expense not found' });
        const v = input({ ...row(existing), ...(req.body || {}) });
        if (v.error) return res.status(400).json({ detail: v.error, field: v.field });
        await query(
            'UPDATE shop_expenses SET category = ?, amount = ?, expense_date = ?, mode = ?, note = ?, updated_at = ? WHERE id = ? AND user_id = ?',
            [v.data.category, v.data.amount, v.data.date, v.data.mode, v.data.note, new Date().toISOString(), existing.id, req.user.id]
        );
        res.json(row(await queryOne('SELECT * FROM shop_expenses WHERE id = ?', [existing.id])));
    } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const existing = await queryOne('SELECT id FROM shop_expenses WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
        if (!existing) return res.status(404).json({ detail: 'Expense not found' });
        await query('DELETE FROM shop_expenses WHERE id = ? AND user_id = ?', [existing.id, req.user.id]);
        res.json({ ok: true });
    } catch (err) { next(err); }
});

export default router;
