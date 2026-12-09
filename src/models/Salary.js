import { v4 as uuidv4 } from 'uuid';
import { query, queryOne } from '../config/database.js';

// Plan C staff salaries (migration 2026_12_plans_003_salary), kept on the main owner's account for the main shop and
// all branches (branch_id: 'main' or a shop_branches id).
//
// A month for one employee:
//   earned  monthly salary: the salary for the days of the month they were with the shop (joining / leaving month
//           pro-rated), less one day's pay for each absent day.   daily wage: the day rate x days worked.
//   due     earned + bonus - deduction - advance - salary paid      (negative: paid more than earned)

export const PAY_TYPES = ['monthly', 'daily'];
export const ENTRY_KINDS = ['salary', 'advance', 'bonus', 'deduction'];
export const PAY_MODES = ['cash', 'upi', 'bank', 'cheque'];
// attendance of one day: present, absent, half day, paid leave (no cut), weekly off (no cut, not a working day)
export const ATTENDANCE = ['present', 'absent', 'half', 'leave', 'off'];

let attendanceCache = { at: 0, ok: false };
/** salary_attendance exists (migration 004) */
export async function attendanceReady() {
    if (Date.now() - attendanceCache.at < 60_000) return attendanceCache.ok;
    let ok = false;
    try {
        ok = Boolean(await queryOne("SELECT version FROM schema_migrations WHERE version = '2026_12_plans_004_attendance'"));
    } catch (_) {
        ok = false;
    }
    attendanceCache = { at: Date.now(), ok };
    return ok;
}

/**
 * The days a month's attendance gives the salary: { present, absent, half, leave, off, marked, absent_days, worked_days }
 * monthly salary: absent days = absent + half x 0.5 (paid leave and weekly off are paid)
 * daily wage: days worked = present + half x 0.5
 */
export function attendanceDays(marks) {
    const c = { present: 0, absent: 0, half: 0, leave: 0, off: 0 };
    for (const st of Object.values(marks || {})) if (st in c) c[st] += 1;
    const marked = Object.values(c).reduce((a, n) => a + n, 0);
    return { ...c, marked, absent_days: c.absent + c.half * 0.5, worked_days: c.present + c.half * 0.5 };
}

let readyCache = { at: 0, ok: false };
export async function salaryReady() {
    if (Date.now() - readyCache.at < 60_000) return readyCache.ok;
    let ok = false;
    try {
        ok = Boolean(await queryOne("SELECT version FROM schema_migrations WHERE version = '2026_12_plans_003_salary'"));
    } catch (_) {
        ok = false;
    }
    readyCache = { at: Date.now(), ok };
    return ok;
}

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const daysIn = (month) => {
    const [y, m] = month.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const monthStart = (month) => `${month}-01`;
const monthEnd = (month) => `${month}-${String(daysIn(month)).padStart(2, '0')}`;
const dayNo = (date) => Number(String(date).slice(8, 10));

const employeeRow = (r) => ({
    id: r.id,
    branch_id: r.branch_id || 'main',
    name: r.name,
    phone: r.phone || '',
    role: r.role || '',
    pay_type: r.pay_type === 'daily' ? 'daily' : 'monthly',
    amount: r2(r.amount),
    joining_date: String(r.joining_date).slice(0, 10),
    left_date: r.left_date ? String(r.left_date).slice(0, 10) : null,
    status: r.status === 'left' ? 'left' : 'active',
    note: r.note || '',
    created_at: r.created_at
});

const entryRow = (r) => ({
    id: r.id,
    employee_id: r.employee_id,
    month: r.month,
    kind: r.kind,
    amount: r2(r.amount),
    entry_date: String(r.entry_date).slice(0, 10),
    mode: r.mode || 'cash',
    note: r.note || '',
    created_at: r.created_at
});

/** the days of a month an employee was with the shop (0: not at all) */
export function daysWith(emp, month) {
    const start = monthStart(month);
    const end = monthEnd(month);
    if (emp.joining_date > end) return 0;
    if (emp.left_date && emp.left_date < start) return 0;
    const from = emp.joining_date > start ? dayNo(emp.joining_date) : 1;
    const to = emp.left_date && emp.left_date < end ? dayNo(emp.left_date) : daysIn(month);
    return Math.max(0, to - from + 1);
}

/** what an employee earned in a month */
export function earnedFor(emp, month, days = {}) {
    if (emp.pay_type === 'daily') return r2(emp.amount * Math.max(0, Number(days.worked_days) || 0));
    const total = daysIn(month);
    const withShop = daysWith(emp, month);
    const perDay = emp.amount / total;
    const absent = Math.min(withShop, Math.max(0, Number(days.absent_days) || 0));
    return r2(Math.max(0, perDay * (withShop - absent)));
}

export default class Salary {
    // ------------------------------------------------------------ employees

    static async listEmployees(ownerId) {
        const rows = (await query('SELECT * FROM salary_employees WHERE owner_user_id = ? ORDER BY name', [ownerId])) || [];
        return rows.map(employeeRow);
    }

    static async findEmployee(ownerId, id) {
        const r = await queryOne('SELECT * FROM salary_employees WHERE id = ? AND owner_user_id = ?', [id, ownerId]);
        return r ? employeeRow(r) : null;
    }

    static async saveEmployee(ownerId, id, data) {
        const now = new Date().toISOString();
        const row = {
            branch_id: data.branch_id,
            name: data.name,
            phone: data.phone || '',
            role: data.role || '',
            pay_type: data.pay_type,
            amount: data.amount,
            joining_date: data.joining_date,
            left_date: data.status === 'left' ? data.left_date : null,
            status: data.status,
            note: data.note || '',
            updated_at: now
        };
        const keys = Object.keys(row);
        if (id) {
            await query(
                `UPDATE salary_employees SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND owner_user_id = ?`,
                [...keys.map((k) => row[k]), id, ownerId]
            );
        } else {
            id = uuidv4();
            await query(
                `INSERT INTO salary_employees (id, owner_user_id, ${keys.join(', ')}) VALUES (?, ?, ${keys.map(() => '?').join(', ')})`,
                [id, ownerId, ...keys.map((k) => row[k])]
            );
        }
        return Salary.findEmployee(ownerId, id);
    }

    /** an employee with no money recorded is removed; otherwise kept (marked as left) so the records stay right */
    static async removeEmployee(ownerId, id) {
        const used = await queryOne('SELECT id FROM salary_entries WHERE employee_id = ? AND owner_user_id = ? LIMIT 1', [id, ownerId]);
        if (used) return { removed: false, has_records: true };
        await query('DELETE FROM salary_months WHERE employee_id = ? AND owner_user_id = ?', [id, ownerId]);
        await query('DELETE FROM salary_employees WHERE id = ? AND owner_user_id = ?', [id, ownerId]);
        return { removed: true };
    }

    // ------------------------------------------------------------ a month

    static async setDays(ownerId, employeeId, month, { absent_days, worked_days, note }) {
        const existing = await queryOne('SELECT * FROM salary_months WHERE employee_id = ? AND month = ?', [employeeId, month]);
        const now = new Date().toISOString();
        if (existing) {
            await query(
                'UPDATE salary_months SET absent_days = ?, worked_days = ?, note = ?, updated_at = ? WHERE employee_id = ? AND month = ?',
                [absent_days ?? existing.absent_days, worked_days ?? existing.worked_days, note ?? existing.note ?? '', now, employeeId, month]
            );
        } else {
            await query(
                'INSERT INTO salary_months (employee_id, month, owner_user_id, absent_days, worked_days, note, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [employeeId, month, ownerId, absent_days || 0, worked_days || 0, note || '', now]
            );
        }
    }

    static async addEntry(ownerId, employeeId, { month, kind, amount, entry_date, mode, note }) {
        const id = uuidv4();
        await query(
            `INSERT INTO salary_entries (id, owner_user_id, employee_id, month, kind, amount, entry_date, mode, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, ownerId, employeeId, month, kind, amount, entry_date, mode, note || '']
        );
        return entryRow(await queryOne('SELECT * FROM salary_entries WHERE id = ?', [id]));
    }

    static async deleteEntry(ownerId, id) {
        const r = await queryOne('SELECT id FROM salary_entries WHERE id = ? AND owner_user_id = ?', [id, ownerId]);
        if (!r) return false;
        await query('DELETE FROM salary_entries WHERE id = ?', [id]);
        return true;
    }

    /**
     * Every employee who was with the shop in a month (or has money recorded in it), with the month's days, earned,
     * advances, bonus, deductions, paid and due; the entries; and totals for all and for each branch.
     */
    static async monthSheet(ownerId, month) {
        const [employees, days, entries, attendance] = await Promise.all([
            Salary.listEmployees(ownerId),
            query('SELECT * FROM salary_months WHERE owner_user_id = ? AND month = ?', [ownerId, month]),
            query('SELECT * FROM salary_entries WHERE owner_user_id = ? AND month = ? ORDER BY entry_date, created_at', [ownerId, month]),
            Salary.attendanceFor(ownerId, month)
        ]);
        const daysOf = new Map((days || []).map((d) => [d.employee_id, d]));
        const entriesOf = new Map();
        for (const e of (entries || []).map(entryRow)) {
            if (!entriesOf.has(e.employee_id)) entriesOf.set(e.employee_id, []);
            entriesOf.get(e.employee_id).push(e);
        }
        const rows = [];
        for (const emp of employees) {
            const list = entriesOf.get(emp.id) || [];
            if (!daysWith(emp, month) && !list.length) continue;
            // a month with attendance takes its days from it; otherwise the days typed on the salary page
            const att = attendanceDays(attendance[emp.id]);
            const fromAttendance = att.marked > 0;
            const d = fromAttendance ? { absent_days: att.absent_days, worked_days: att.worked_days } : (daysOf.get(emp.id) || {});
            const sum = (kind) => r2(list.filter((e) => e.kind === kind).reduce((a, e) => a + e.amount, 0));
            const earned = earnedFor(emp, month, d);
            const paid = sum('salary');
            const advance = sum('advance');
            const bonus = sum('bonus');
            const deduction = sum('deduction');
            const due = r2(earned + bonus - deduction - advance - paid);
            rows.push({
                ...emp,
                days_in_month: daysIn(month),
                days_with_shop: daysWith(emp, month),
                absent_days: Number(d.absent_days) || 0,
                worked_days: Number(d.worked_days) || 0,
                month_note: (daysOf.get(emp.id) || {}).note || '',
                from_attendance: fromAttendance,
                attendance: fromAttendance ? att : null,
                earned, bonus, deduction, advance, paid, due,
                state: due <= 0.009 && (earned > 0 || paid > 0) ? 'paid' : (paid > 0 || advance > 0 ? 'part' : 'unpaid'),
                entries: list
            });
        }
        const add = (t, r) => {
            t.employees += 1;
            for (const k of ['earned', 'bonus', 'deduction', 'advance', 'paid']) t[k] = r2(t[k] + r[k]);
            t.due = r2(t.due + Math.max(0, r.due));
            return t;
        };
        const blank = () => ({ employees: 0, earned: 0, bonus: 0, deduction: 0, advance: 0, paid: 0, due: 0 });
        const totals = rows.reduce(add, blank());
        const byBranch = {};
        for (const r of rows) byBranch[r.branch_id] = add(byBranch[r.branch_id] || blank(), r);
        return { month, days_in_month: daysIn(month), employees: rows, totals, by_branch: byBranch };
    }

    // ------------------------------------------------------------ attendance

    /** { [employeeId]: { 'YYYY-MM-DD': status } } for a month */
    static async attendanceFor(ownerId, month) {
        if (!(await attendanceReady())) return {};
        const rows = (await query(
            'SELECT employee_id, day, status FROM salary_attendance WHERE owner_user_id = ? AND day >= ? AND day <= ?',
            [ownerId, monthStart(month), monthEnd(month)]
        ).catch(() => [])) || [];
        const out = {};
        for (const r of rows) {
            if (!out[r.employee_id]) out[r.employee_id] = {};
            out[r.employee_id][String(r.day).slice(0, 10)] = r.status;
        }
        return out;
    }

    /** marks of one day: [{ employee_id, status | null }] (null clears the day) */
    static async setAttendance(ownerId, day, marks) {
        const now = new Date().toISOString();
        for (const m of marks) {
            await query('DELETE FROM salary_attendance WHERE employee_id = ? AND day = ? AND owner_user_id = ?', [m.employee_id, day, ownerId]);
            if (m.status) {
                await query(
                    'INSERT INTO salary_attendance (employee_id, day, owner_user_id, status, updated_at) VALUES (?, ?, ?, ?, ?)',
                    [m.employee_id, day, ownerId, m.status, now]
                );
            }
        }
    }

    /** one employee's months (newest first, up to 12) for their history and payslips */
    static async history(ownerId, employeeId, months) {
        const out = [];
        for (const m of months) {
            const sheet = await Salary.monthSheet(ownerId, m);
            const row = sheet.employees.find((e) => e.id === employeeId);
            if (row) out.push({ month: m, earned: row.earned, bonus: row.bonus, deduction: row.deduction, advance: row.advance, paid: row.paid, due: row.due, state: row.state, entries: row.entries });
        }
        return out;
    }
}
