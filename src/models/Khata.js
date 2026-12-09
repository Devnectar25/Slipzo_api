import { v4 as uuidv4 } from 'uuid';
import { query, queryOne, insert } from '../config/database.js';
import Bill from './Bill.js';

// Khata book: a cafe / tea shop's regular customers who take things on credit and pay at the end of the month.
// Each entry is either "credit" (the customer took goods worth the amount) or "payment" (the customer paid the shop).
// A customer's balance is all credit minus all payments: what they still owe. Dates are the shop's own calendar days
// ("YYYY-MM-DD"), so a month is simply every entry_date that starts with "YYYY-MM".

export const KINDS = ['credit', 'payment'];

const money = (v) => Math.round((Number(v) || 0) * 100) / 100;

/** first day of the month and of the next one: "2026-12" -> ["2026-12-01", "2027-01-01"] */
export const monthRange = (month) => {
    const [y, m] = month.split('-').map(Number);
    const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
    return [`${month}-01`, `${next}-01`];
};

const customerRow = (r) => ({
    id: r.id,
    name: r.name,
    phone: r.phone || '',
    note: r.note || '',
    created_at: r.created_at
});

const entryRow = (r) => ({
    id: r.id,
    customer_id: r.customer_id,
    kind: r.kind,
    amount: money(r.amount),
    note: r.note || '',
    entry_date: r.entry_date,
    bill_id: r.bill_id || null,
    created_at: r.created_at
});

export default class Khata {
    static async createCustomer(userId, { name, phone = '', note = '' }) {
        const row = { id: uuidv4(), user_id: userId, name, phone, note };
        await insert('khata_customers', row);
        return customerRow(row);
    }

    static async findCustomer(userId, id) {
        const r = await queryOne('SELECT * FROM khata_customers WHERE id = ? AND user_id = ?', [id, userId]);
        return r ? customerRow(r) : null;
    }

    static async updateCustomer(userId, id, { name, phone, note }) {
        await query(
            'UPDATE khata_customers SET name = ?, phone = ?, note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
            [name, phone, note, id, userId]
        );
        return Khata.findCustomer(userId, id);
    }

    /** the customer and every entry of theirs */
    static async deleteCustomer(userId, id) {
        await query('DELETE FROM khata_entries WHERE customer_id = ? AND user_id = ?', [id, userId]);
        await query('DELETE FROM khata_customers WHERE id = ? AND user_id = ?', [id, userId]);
    }

    static async addEntry(userId, customerId, { kind, amount, note = '', entry_date, created_by = null }) {
        const row = { id: uuidv4(), user_id: userId, customer_id: customerId, kind, amount: money(amount), note, entry_date, created_by };
        await insert('khata_entries', row);
        return entryRow(row);
    }

    static async findEntry(userId, id) {
        const r = await queryOne('SELECT * FROM khata_entries WHERE id = ? AND user_id = ?', [id, userId]);
        return r ? entryRow(r) : null;
    }

    static async deleteEntry(userId, id) {
        await query('DELETE FROM khata_entries WHERE id = ? AND user_id = ?', [id, userId]);
    }

    /**
     * Every customer with their month: opening (owed from before the month), credit and paid in the month, and
     * closing (owed at the end of it). Plus the shop's totals.
     */
    static async monthSummary(userId, month) {
        const [from, to] = monthRange(month);
        const customers = await query('SELECT * FROM khata_customers WHERE user_id = ? ORDER BY name', [userId]);
        const sums = await query(
            `SELECT customer_id,
                    SUM(CASE WHEN entry_date < ? AND kind = 'credit' THEN amount ELSE 0 END) AS before_credit,
                    SUM(CASE WHEN entry_date < ? AND kind = 'payment' THEN amount ELSE 0 END) AS before_paid,
                    SUM(CASE WHEN entry_date >= ? AND entry_date < ? AND kind = 'credit' THEN amount ELSE 0 END) AS credit,
                    SUM(CASE WHEN entry_date >= ? AND entry_date < ? AND kind = 'payment' THEN amount ELSE 0 END) AS paid,
                    MAX(CASE WHEN entry_date < ? THEN entry_date ELSE NULL END) AS last_entry
             FROM khata_entries WHERE user_id = ? GROUP BY customer_id`,
            [from, from, from, to, from, to, to, userId]
        );
        const byCustomer = new Map((sums || []).map((s) => [s.customer_id, s]));
        const totals = { opening: 0, credit: 0, paid: 0, closing: 0, customers: 0, owing: 0 };
        const list = (customers || []).map((c) => {
            const s = byCustomer.get(c.id) || {};
            const opening = money(Number(s.before_credit || 0) - Number(s.before_paid || 0));
            const credit = money(s.credit);
            const paid = money(s.paid);
            const closing = money(opening + credit - paid);
            totals.opening += opening;
            totals.credit += credit;
            totals.paid += paid;
            totals.closing += closing;
            totals.customers += 1;
            if (closing > 0) totals.owing += 1;
            return { ...customerRow(c), opening, credit, paid, closing, last_entry: s.last_entry || null };
        });
        for (const k of ['opening', 'credit', 'paid', 'closing']) totals[k] = money(totals[k]);
        return { month, customers: list, totals };
    }

    /**
     * Several months at once (Plan C's whole-year khata): for every customer and every month its opening, credit, paid
     * and closing, plus the year's totals. months: "YYYY-MM", oldest first, one after another.
     */
    static async yearSummary(userId, months) {
        const first = monthRange(months[0])[0];
        const end = monthRange(months[months.length - 1])[1];
        const customers = (await query('SELECT * FROM khata_customers WHERE user_id = ? ORDER BY name', [userId])) || [];
        const before = (await query(
            `SELECT customer_id, SUM(CASE WHEN kind = 'credit' THEN amount ELSE -amount END) AS bal
             FROM khata_entries WHERE user_id = ? AND entry_date < ? GROUP BY customer_id`,
            [userId, first]
        )) || [];
        const rows = (await query(
            `SELECT customer_id, kind, amount, entry_date FROM khata_entries WHERE user_id = ? AND entry_date >= ? AND entry_date < ?`,
            [userId, first, end]
        )) || [];
        const opening = new Map(before.map((r) => [r.customer_id, money(r.bal)]));
        const moves = new Map(); // customer -> month -> { credit, paid }
        for (const r of rows) {
            const key = String(r.entry_date).slice(0, 7);
            if (!moves.has(r.customer_id)) moves.set(r.customer_id, {});
            const m = moves.get(r.customer_id);
            m[key] = m[key] || { credit: 0, paid: 0 };
            if (r.kind === 'credit') m[key].credit += Number(r.amount) || 0;
            else m[key].paid += Number(r.amount) || 0;
        }
        const monthTotals = Object.fromEntries(months.map((k) => [k, { opening: 0, credit: 0, paid: 0, closing: 0 }]));
        const list = customers.map((c) => {
            let bal = opening.get(c.id) || 0;
            const yearOpening = money(bal);
            let credit = 0;
            let paid = 0;
            const byMonth = {};
            for (const k of months) {
                const mv = moves.get(c.id)?.[k] || { credit: 0, paid: 0 };
                const row = { opening: money(bal), credit: money(mv.credit), paid: money(mv.paid), closing: money(bal + mv.credit - mv.paid) };
                byMonth[k] = row;
                for (const f of ['opening', 'credit', 'paid', 'closing']) monthTotals[k][f] += row[f];
                bal = row.closing;
                credit += mv.credit;
                paid += mv.paid;
            }
            return { ...customerRow(c), opening: yearOpening, credit: money(credit), paid: money(paid), closing: money(bal), months: byMonth };
        });
        for (const k of months) for (const f of ['opening', 'credit', 'paid', 'closing']) monthTotals[k][f] = money(monthTotals[k][f]);
        const totals = {
            opening: money(list.reduce((a, c) => a + c.opening, 0)),
            credit: money(list.reduce((a, c) => a + c.credit, 0)),
            paid: money(list.reduce((a, c) => a + c.paid, 0)),
            closing: money(list.reduce((a, c) => a + c.closing, 0)),
            customers: list.length,
            owing: list.filter((c) => c.closing > 0).length
        };
        return { months, customers: list, month_totals: monthTotals, totals };
    }

    /** one customer's month: their opening balance and the month's entries, oldest first */
    static async customerMonth(userId, customerId, month) {
        const [from, to] = monthRange(month);
        const before = await queryOne(
            `SELECT SUM(CASE WHEN kind = 'credit' THEN amount ELSE -amount END) AS bal
             FROM khata_entries WHERE user_id = ? AND customer_id = ? AND entry_date < ?`,
            [userId, customerId, from]
        );
        const rows = await query(
            `SELECT * FROM khata_entries WHERE user_id = ? AND customer_id = ? AND entry_date >= ? AND entry_date < ?
             ORDER BY entry_date, created_at`,
            [userId, customerId, from, to]
        );
        const entries = (rows || []).map(entryRow);
        // an entry made from a bill carries that bill's items, for the entry's details and the month statement
        await Promise.all(entries.filter((e) => e.bill_id).map(async (e) => {
            const bill = await Bill.findByIdAndUser(e.bill_id, userId).catch(() => null);
            if (!bill) return;
            e.bill = {
                id: bill.id,
                number: bill.number || '',
                created_at: bill.created_at,
                subtotal: money(bill.subtotal),
                discount: money(bill.discount_amount ?? bill.discount),
                tax_amount: money(bill.tax_amount),
                total: money(bill.total),
                items: (bill.items || []).map((it) => ({
                    name: it.name,
                    quantity: Number(it.quantity) || 0,
                    rate: money(it.rate),
                    unit: it.unit || '',
                    amount: money((Number(it.quantity) || 0) * (Number(it.rate) || 0))
                }))
            };
        }));
        const opening = money(before?.bal);
        const credit = money(entries.filter((e) => e.kind === 'credit').reduce((a, e) => a + e.amount, 0));
        const paid = money(entries.filter((e) => e.kind === 'payment').reduce((a, e) => a + e.amount, 0));
        return { month, opening, credit, paid, closing: money(opening + credit - paid), entries };
    }

    // ---------- bills put on a customer's khata from the New Bill screen ----------
    // A bill with payment "Khata Book" is one credit entry, linked to the bill by bill_id, so editing the bill changes
    // the entry and deleting the bill removes it.

    static async entryForBill(userId, billId) {
        const r = await queryOne('SELECT * FROM khata_entries WHERE user_id = ? AND bill_id = ?', [userId, billId]);
        return r ? entryRow(r) : null;
    }

    /** puts the bill on the customer's khata, or brings its entry up to date (amount, customer) */
    static async linkBill(userId, customerId, { billId, number = '', total, date, createdBy = null }) {
        const note = number ? `Bill #${number}` : 'Bill';
        const existing = await Khata.entryForBill(userId, billId);
        if (existing) {
            await query(
                'UPDATE khata_entries SET customer_id = ?, amount = ?, note = ? WHERE id = ? AND user_id = ?',
                [customerId, money(total), note, existing.id, userId]
            );
            return Khata.findEntry(userId, existing.id);
        }
        const row = {
            id: uuidv4(), user_id: userId, customer_id: customerId, kind: 'credit', amount: money(total),
            note, entry_date: date, created_by: createdBy, bill_id: billId
        };
        await insert('khata_entries', row);
        return entryRow(row);
    }

    static async unlinkBill(userId, billId) {
        await query('DELETE FROM khata_entries WHERE user_id = ? AND bill_id = ?', [userId, billId]);
    }
}
