import express from 'express';
import { authMiddleware } from '../middleware/auth.js';
import Salary, { salaryReady, attendanceReady, attendanceDays, daysWith, PAY_TYPES, ENTRY_KINDS, PAY_MODES, ATTENDANCE } from '../models/Salary.js';
import Branch from '../models/Branch.js';
import { queryOne } from '../config/database.js';
import { getEntitlements, addMonths, currentMonthKey } from '../utils/planEntitlements.js';

// Plan C staff salaries for the main shop and all its branches, for the main owner only (/api/salary is never switched
// into a branch, middleware/auth.js).
//   GET    /api/salary?month=YYYY-MM                  the month: every employee, what they earned / got / are owed
//   POST   /api/salary/employees                       { name, phone, role, branch_id, pay_type, amount, joining_date, ... }
//   PUT    /api/salary/employees/:id                   the same fields
//   DELETE /api/salary/employees/:id                   removed when no money was recorded, else refused (mark as left)
//   PUT    /api/salary/employees/:id/days              { month, absent_days | worked_days, note }
//   POST   /api/salary/employees/:id/entries           { month, kind, amount, date, mode, note }
//   DELETE /api/salary/entries/:id
//   GET    /api/salary/employees/:id/history           the last 12 months
//   GET    /api/salary/attendance?month=YYYY-MM        every employee's attendance of the month
//   PUT    /api/salary/attendance                      { day, marks: [{ employee_id, status | null }] }

const router = express.Router();
router.use(authMiddleware);

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} .,&'()\-/]*$/u;
const MAX_MONTHLY = 1000000;
const MAX_DAILY = 100000;
const MAX_ENTRY = 1000000;

const bad = (res, detail, field) => res.status(400).json({ detail, field });
const text = (v) => String(v ?? '').trim();
const todayIst = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
const realDate = (d) => {
    if (!DATE_RE.test(d)) return false;
    const [y, m, day] = d.split('-').map(Number);
    const x = new Date(Date.UTC(y, m - 1, day));
    return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === day;
};
const cleanMobile = (v) => {
    let d = String(v ?? '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    return d;
};

/** the owner may manage salaries: signed in as themself, Plan C, tables in place */
const owner = async (req, res) => {
    if (req.staffOf) {
        res.status(403).json({ detail: 'Only the shop owner can manage salaries.' });
        return null;
    }
    const ent = await getEntitlements(req.user.id);
    if (ent.branch_of) {
        res.status(403).json({ detail: 'Salaries are managed from the main shop.' });
        return null;
    }
    if (!ent.salary || ent.needs_plan) {
        res.status(403).json({ code: 'PLAN_FEATURE', feature: 'salary', detail: 'Staff salary management is part of Plan C. Upgrade your plan to use it.' });
        return null;
    }
    if (!(await salaryReady())) {
        res.status(409).json({ detail: 'Salaries are not set up on the server yet. Run `npm run plans:migrate` on the API.' });
        return null;
    }
    return ent;
};

/** the main shop and the owner's branches: [{ id, name }] */
const shopsOf = async (ownerId) => {
    const main = await queryOne('SELECT name FROM shops WHERE user_id = ?', [ownerId]).catch(() => null);
    const branches = await Branch.listForOwner(ownerId);
    return [{ id: 'main', name: main?.name || 'Main shop', main: true }, ...branches.map((b) => ({ id: b.id, name: b.name, main: false }))];
};

/** the fields of an employee, checked; { error, field } or { data } */
const PERSON_RE = /^[\p{L}][\p{L}\p{M} .'-]*$/u;
const letterCount = (v) => (String(v).match(/\p{L}/gu) || []).length;
const MIN_PAY = { monthly: 500, daily: 50 };

const employeeInput = async (ownerId, body) => {
    const name = text(body.name).replace(/\s+/g, ' ');
    if (!name) return { error: 'Please enter the employee\'s name.', field: 'name' };
    if (name.length < 2 || letterCount(name) < 2) return { error: 'The name must have at least 2 letters.', field: 'name' };
    if (name.length > 60) return { error: 'Keep the name within 60 characters.', field: 'name' };
    if (!PERSON_RE.test(name)) return { error: 'Use letters and spaces only in the name (no numbers or symbols).', field: 'name' };

    const phone = cleanMobile(body.phone);
    if (!text(body.phone)) return { error: 'Please enter the employee\'s mobile number.', field: 'phone' };
    if (phone.length !== 10) return { error: 'Enter a 10-digit mobile number.', field: 'phone' };
    if (!/^[6-9]/.test(phone)) return { error: 'An Indian mobile number starts with 6, 7, 8 or 9.', field: 'phone' };
    if (/^(\d)\1{9}$/.test(phone) || phone === '9876543210' || phone === '1234567890') return { error: 'Please enter a real mobile number.', field: 'phone' };

    const role = text(body.role).replace(/\s+/g, ' ');
    if (!role) return { error: 'Please enter the role (e.g. Cashier, Cook, Helper).', field: 'role' };
    if (role.length < 2 || letterCount(role) < 2) return { error: 'The role must have at least 2 letters.', field: 'role' };
    if (role.length > 40) return { error: 'Keep the role within 40 characters.', field: 'role' };
    if (!PERSON_RE.test(role)) return { error: 'Use letters and spaces only in the role.', field: 'role' };

    const branchId = text(body.branch_id) || 'main';
    if (!(await shopsOf(ownerId)).some((s) => s.id === branchId)) return { error: 'Please choose the shop or branch this employee works at.', field: 'branch_id' };

    const payType = PAY_TYPES.includes(body.pay_type) ? body.pay_type : null;
    if (!payType) return { error: 'Choose monthly salary or daily wage.', field: 'pay_type' };
    const amount = Number(body.amount);
    const max = payType === 'daily' ? MAX_DAILY : MAX_MONTHLY;
    if (!Number.isFinite(amount) || amount <= 0) return { error: payType === 'daily' ? 'Please enter the daily wage.' : 'Please enter the monthly salary.', field: 'amount' };
    if (amount < MIN_PAY[payType]) return { error: payType === 'daily' ? `The daily wage should be at least ₹${MIN_PAY.daily}.` : `The monthly salary should be at least ₹${MIN_PAY.monthly}.`, field: 'amount' };
    if (amount > max) return { error: `The amount can be at most ₹${max.toLocaleString('en-IN')}.`, field: 'amount' };
    if (Math.round(amount * 100) !== amount * 100) return { error: 'Use at most 2 decimals in the amount.', field: 'amount' };

    const joining = text(body.joining_date);
    if (!realDate(joining)) return { error: 'Please choose the joining date.', field: 'joining_date' };
    if (joining > todayIst()) return { error: 'The joining date cannot be in the future.', field: 'joining_date' };
    if (joining < `${Number(todayIst().slice(0, 4)) - 40}${todayIst().slice(4)}`) return { error: 'The joining date is too far back (at most 40 years).', field: 'joining_date' };

    const status = body.status === 'left' ? 'left' : 'active';
    let left = null;
    if (status === 'left') {
        left = text(body.left_date);
        if (!realDate(left)) return { error: 'Please choose the last working day.', field: 'left_date' };
        if (left < joining) return { error: 'The last working day cannot be before the joining date.', field: 'left_date' };
        if (left > todayIst()) return { error: 'The last working day cannot be in the future.', field: 'left_date' };
    }
    const note = text(body.note);
    if (note.length > 200) return { error: 'Keep the note within 200 characters.', field: 'note' };
    return { data: { name, phone, role, branch_id: branchId, pay_type: payType, amount: Math.round(amount * 100) / 100, joining_date: joining, status, left_date: left, note } };
};

/** a month that may be filled in: from the joining month up to this month */
const monthProblem = (month, emp) => {
    if (!MONTH_RE.test(month)) return 'Choose a month.';
    if (month > currentMonthKey()) return 'You cannot fill in a month that has not started.';
    if (emp && month < emp.joining_date.slice(0, 7)) return 'This month is before the employee joined.';
    return null;
};

// ---------------------------------------------------------------- the month

router.get('/', async (req, res, next) => {
    try {
        const ent = await owner(req, res);
        if (!ent) return;
        const current = currentMonthKey();
        const month = MONTH_RE.test(String(req.query.month || '')) && String(req.query.month) <= current ? String(req.query.month) : current;
        const [sheet, shops] = await Promise.all([Salary.monthSheet(req.user.id, month), shopsOf(req.user.id)]);
        res.json({
            ...sheet,
            shops,
            months: Array.from({ length: 12 }, (_, i) => addMonths(current, -i)),
            today: todayIst(),
            pay_types: PAY_TYPES,
            entry_kinds: ENTRY_KINDS,
            pay_modes: PAY_MODES
        });
    } catch (err) { next(err); }
});

// ---------------------------------------------------------------- employees

// every employee (for picking who gets app access: Staff & Sub-Users)
router.get('/employees', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const [employees, shops] = await Promise.all([Salary.listEmployees(req.user.id), shopsOf(req.user.id)]);
        res.json({ employees, shops });
    } catch (err) { next(err); }
});

router.post('/employees', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const input = await employeeInput(req.user.id, req.body || {});
        if (input.error) return bad(res, input.error, input.field);
        const all = await Salary.listEmployees(req.user.id);
        if (all.length >= 500) return bad(res, 'You can keep up to 500 employees.');
        if (input.data.phone && all.some((e) => e.phone === input.data.phone && e.status === 'active')) {
            return bad(res, 'An active employee already has this mobile number.', 'phone');
        }
        res.status(201).json(await Salary.saveEmployee(req.user.id, null, input.data));
    } catch (err) { next(err); }
});

router.put('/employees/:id', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const emp = await Salary.findEmployee(req.user.id, req.params.id);
        if (!emp) return res.status(404).json({ detail: 'Employee not found' });
        const input = await employeeInput(req.user.id, { ...emp, ...(req.body || {}) });
        if (input.error) return bad(res, input.error, input.field);
        const all = await Salary.listEmployees(req.user.id);
        if (input.data.phone && all.some((e) => e.id !== emp.id && e.phone === input.data.phone && e.status === 'active')) {
            return bad(res, 'An active employee already has this mobile number.', 'phone');
        }
        res.json(await Salary.saveEmployee(req.user.id, emp.id, input.data));
    } catch (err) { next(err); }
});

router.delete('/employees/:id', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const emp = await Salary.findEmployee(req.user.id, req.params.id);
        if (!emp) return res.status(404).json({ detail: 'Employee not found' });
        const out = await Salary.removeEmployee(req.user.id, emp.id);
        if (!out.removed) {
            return res.status(409).json({ code: 'HAS_RECORDS', detail: 'Salary or advances were recorded for this employee, so they are kept. Mark them as "Left" instead.' });
        }
        res.json(out);
    } catch (err) { next(err); }
});

router.get('/employees/:id/history', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const emp = await Salary.findEmployee(req.user.id, req.params.id);
        if (!emp) return res.status(404).json({ detail: 'Employee not found' });
        const current = currentMonthKey();
        const months = Array.from({ length: 12 }, (_, i) => addMonths(current, -i)).filter((m) => m >= emp.joining_date.slice(0, 7));
        res.json({ employee: emp, months: await Salary.history(req.user.id, emp.id, months) });
    } catch (err) { next(err); }
});

// ---------------------------------------------------------------- a month of one employee

router.put('/employees/:id/days', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const emp = await Salary.findEmployee(req.user.id, req.params.id);
        if (!emp) return res.status(404).json({ detail: 'Employee not found' });
        const month = text(req.body?.month);
        const mp = monthProblem(month, emp);
        if (mp) return bad(res, mp, 'month');
        // a month with attendance takes its days from it (the attendance page changes them)
        const marks = (await Salary.attendanceFor(req.user.id, month))[emp.id];
        if ((req.body?.absent_days !== undefined || req.body?.worked_days !== undefined) && attendanceDays(marks).marked > 0) {
            return res.status(409).json({ code: 'FROM_ATTENDANCE', detail: 'This month\'s days come from attendance. Change them on the Attendance page.' });
        }
        const withShop = daysWith(emp, month);
        const half = (v) => Math.round(Number(v) * 2) / 2;
        const patch = {};
        if (req.body?.absent_days !== undefined) {
            const v = Number(req.body.absent_days);
            if (!Number.isFinite(v) || v < 0) return bad(res, 'Absent days cannot be less than 0.', 'absent_days');
            if (half(v) !== v) return bad(res, 'Use whole or half days (e.g. 1.5).', 'absent_days');
            if (v > withShop) return bad(res, `Absent days can be at most ${withShop} (the days this employee was with the shop this month).`, 'absent_days');
            patch.absent_days = v;
        }
        if (req.body?.worked_days !== undefined) {
            const v = Number(req.body.worked_days);
            if (!Number.isFinite(v) || v < 0) return bad(res, 'Days worked cannot be less than 0.', 'worked_days');
            if (half(v) !== v) return bad(res, 'Use whole or half days (e.g. 1.5).', 'worked_days');
            if (v > withShop) return bad(res, `Days worked can be at most ${withShop} (the days this employee was with the shop this month).`, 'worked_days');
            patch.worked_days = v;
        }
        if (req.body?.note !== undefined) {
            const note = text(req.body.note);
            if (note.length > 200) return bad(res, 'Keep the note within 200 characters.', 'note');
            patch.note = note;
        }
        await Salary.setDays(req.user.id, emp.id, month, patch);
        res.json({ ok: true });
    } catch (err) { next(err); }
});

router.post('/employees/:id/entries', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        const emp = await Salary.findEmployee(req.user.id, req.params.id);
        if (!emp) return res.status(404).json({ detail: 'Employee not found' });
        const body = req.body || {};
        const month = text(body.month);
        const mp = monthProblem(month, emp);
        if (mp) return bad(res, mp, 'month');
        const kind = ENTRY_KINDS.includes(body.kind) ? body.kind : null;
        if (!kind) return bad(res, 'Choose salary, advance, bonus or deduction.', 'kind');
        const amount = Number(body.amount);
        if (!Number.isFinite(amount) || amount <= 0) return bad(res, 'Please enter an amount more than 0.', 'amount');
        if (amount > MAX_ENTRY) return bad(res, `The amount can be at most ₹${MAX_ENTRY.toLocaleString('en-IN')}.`, 'amount');
        if (Math.round(amount * 100) !== amount * 100) return bad(res, 'Use at most 2 decimals in the amount.', 'amount');
        const date = text(body.date) || todayIst();
        if (!realDate(date)) return bad(res, 'Please choose a valid date.', 'date');
        if (date > todayIst()) return bad(res, 'The date cannot be in the future.', 'date');
        if (date < emp.joining_date) return bad(res, 'The date cannot be before the employee joined.', 'date');
        const mode = PAY_MODES.includes(body.mode) ? body.mode : 'cash';
        const note = text(body.note);
        if (note.length > 120) return bad(res, 'Keep the note within 120 characters.', 'note');
        res.status(201).json(await Salary.addEntry(req.user.id, emp.id, { month, kind, amount: Math.round(amount * 100) / 100, entry_date: date, mode, note }));
    } catch (err) { next(err); }
});

router.delete('/entries/:id', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        if (!(await Salary.deleteEntry(req.user.id, req.params.id))) return res.status(404).json({ detail: 'Entry not found' });
        res.json({ ok: true });
    } catch (err) { next(err); }
});

// ---------------------------------------------------------------- attendance

router.get('/attendance', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        if (!(await attendanceReady())) return res.status(409).json({ detail: 'Attendance is not set up on the server yet. Run `npm run plans:migrate` on the API.' });
        const current = currentMonthKey();
        const month = MONTH_RE.test(String(req.query.month || '')) && String(req.query.month) <= current ? String(req.query.month) : current;
        const [employees, marks, shops] = await Promise.all([
            Salary.listEmployees(req.user.id),
            Salary.attendanceFor(req.user.id, month),
            shopsOf(req.user.id)
        ]);
        const list = employees
            .filter((e) => daysWith(e, month) > 0 || marks[e.id])
            .map((e) => ({ ...e, marks: marks[e.id] || {}, summary: attendanceDays(marks[e.id]) }));
        res.json({ month, employees: list, shops, months: Array.from({ length: 12 }, (_, i) => addMonths(current, -i)), today: todayIst(), statuses: ATTENDANCE });
    } catch (err) { next(err); }
});

router.put('/attendance', async (req, res, next) => {
    try {
        if (!(await owner(req, res))) return;
        if (!(await attendanceReady())) return res.status(409).json({ detail: 'Attendance is not set up on the server yet. Run `npm run plans:migrate` on the API.' });
        const day = text(req.body?.day);
        if (!realDate(day)) return bad(res, 'Please choose a valid date.', 'day');
        if (day > todayIst()) return bad(res, 'Attendance cannot be marked for a future date.', 'day');
        const marks = Array.isArray(req.body?.marks) ? req.body.marks : [];
        if (!marks.length) return bad(res, 'Nothing to save.');
        if (marks.length > 500) return bad(res, 'Too many employees at once.');
        const employees = new Map((await Salary.listEmployees(req.user.id)).map((e) => [e.id, e]));
        const clean = [];
        for (const m of marks) {
            const emp = employees.get(String(m?.employee_id || ''));
            if (!emp) return bad(res, 'One of the employees was not found. Please reload the page.');
            const status = m.status === null || m.status === '' ? null : String(m.status);
            if (status !== null && !ATTENDANCE.includes(status)) return bad(res, 'Choose present, absent, half day, paid leave or weekly off.');
            if (status !== null && day < emp.joining_date) return bad(res, `${emp.name} joined on ${emp.joining_date}; attendance cannot be marked before that.`);
            if (status !== null && emp.left_date && day > emp.left_date) return bad(res, `${emp.name} left on ${emp.left_date}; attendance cannot be marked after that.`);
            clean.push({ employee_id: emp.id, status });
        }
        await Salary.setAttendance(req.user.id, day, clean);
        res.json({ ok: true, saved: clean.length });
    } catch (err) { next(err); }
});

export default router;
