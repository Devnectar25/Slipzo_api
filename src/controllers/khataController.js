import { v4 as uuidv4 } from 'uuid';
import Khata, { KINDS } from '../models/Khata.js';
import { supabase } from '../config/database.js';
import { PLANS_ENABLED, getEntitlements, khataMonths } from '../utils/planEntitlements.js';

// Khata book API. Everything is keyed on req.user.id, which for a worker is the shop owner (middleware/auth.js), so a
// worker at the counter writes into the owner's khata. Deleting is for the owner only.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MAX_AMOUNT = 1e7;

// this month in India (the shops' time), so it changes at their midnight
const thisMonth = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);
const monthOf = (req) => (MONTH.test(String(req.query.month || '')) ? String(req.query.month) : thisMonth());
const clean = (v, max) => String(v ?? '').trim().slice(0, max);

// Yearly plans: Plan B opens last month and this month, Plan C every month of its plan year (utils/planEntitlements.js).
// null: any month (plans off, or an account from before the plans).
const allowedMonths = async (req) => (PLANS_ENABLED ? khataMonths(await getEntitlements(req.user.id)) : null);
const monthRefused = (res, months) => res.status(403).json({
    code: 'PLAN_KHATA_MONTH',
    detail: 'This month is not part of your plan\'s khata. Upgrade your plan to see older months.',
    months
});
const isStaff = (req) => Boolean(req.staffOf);

const customerInput = (body) => {
    const name = clean(body.name, 80);
    const phone = clean(body.phone, 15).replace(/[^\d+]/g, '');
    const note = clean(body.note, 200);
    if (name.length < 1) return { error: 'Customer name is required' };
    if (phone && !/^\+?\d{10,13}$/.test(phone)) return { error: 'Please enter a valid 10-digit mobile number' };
    return { name, phone, note };
};

export const getMonth = async (req, res, next) => {
    try {
        const months = await allowedMonths(req);
        if (months && !months.includes(monthOf(req))) return monthRefused(res, months);
        res.json({ ...(await Khata.monthSummary(req.user.id, monthOf(req))), allowed_months: months });
    } catch (err) { next(err); }
};

export const createCustomer = async (req, res, next) => {
    try {
        const input = customerInput(req.body || {});
        if (input.error) return res.status(400).json({ detail: input.error });
        res.status(201).json(await Khata.createCustomer(req.user.id, input));
    } catch (err) { next(err); }
};

export const getCustomer = async (req, res, next) => {
    try {
        const customer = await Khata.findCustomer(req.user.id, req.params.id);
        if (!customer) return res.status(404).json({ detail: 'Customer not found' });
        const months = await allowedMonths(req);
        if (months && !months.includes(monthOf(req))) return monthRefused(res, months);
        res.json({ customer, ...(await Khata.customerMonth(req.user.id, customer.id, monthOf(req))) });
    } catch (err) { next(err); }
};

export const updateCustomer = async (req, res, next) => {
    try {
        const customer = await Khata.findCustomer(req.user.id, req.params.id);
        if (!customer) return res.status(404).json({ detail: 'Customer not found' });
        const input = customerInput({ ...customer, ...(req.body || {}) });
        if (input.error) return res.status(400).json({ detail: input.error });
        res.json(await Khata.updateCustomer(req.user.id, customer.id, input));
    } catch (err) { next(err); }
};

export const deleteCustomer = async (req, res, next) => {
    try {
        if (isStaff(req)) return res.status(403).json({ detail: 'Only the shop owner can do this.' });
        const customer = await Khata.findCustomer(req.user.id, req.params.id);
        if (!customer) return res.status(404).json({ detail: 'Customer not found' });
        await Khata.deleteCustomer(req.user.id, customer.id);
        res.json({ ok: true });
    } catch (err) { next(err); }
};

export const addEntry = async (req, res, next) => {
    try {
        const customer = await Khata.findCustomer(req.user.id, req.params.id);
        if (!customer) return res.status(404).json({ detail: 'Customer not found' });
        const body = req.body || {};
        const kind = String(body.kind || '');
        const amount = Number(body.amount);
        const entryDate = DATE.test(String(body.date || '')) ? String(body.date) : new Date().toISOString().slice(0, 10);
        if (!KINDS.includes(kind)) return res.status(400).json({ detail: 'Choose credit or payment' });
        if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ detail: 'Amount must be more than 0' });
        if (amount > MAX_AMOUNT) return res.status(400).json({ detail: 'Amount is too large' });
        const months = await allowedMonths(req);
        if (months && !months.includes(entryDate.slice(0, 7))) return monthRefused(res, months);
        const entry = await Khata.addEntry(req.user.id, customer.id, {
            kind,
            amount,
            note: clean(body.note, 200),
            entry_date: entryDate,
            created_by: req.authUser?.id || req.user.id
        });
        res.status(201).json(entry);
    } catch (err) { next(err); }
};

export const deleteEntry = async (req, res, next) => {
    try {
        if (isStaff(req)) return res.status(403).json({ detail: 'Only the shop owner can do this.' });
        const entry = await Khata.findEntry(req.user.id, req.params.entryId);
        if (!entry) return res.status(404).json({ detail: 'Entry not found' });
        await Khata.deleteEntry(req.user.id, entry.id);
        res.json({ ok: true });
    } catch (err) { next(err); }
};

/** GET /khata/bills/:billId: the customer a bill was put on (the New Bill screen, editing a bill) */
export const getBillEntry = async (req, res, next) => {
    try {
        const entry = await Khata.entryForBill(req.user.id, req.params.billId);
        const customer = entry ? await Khata.findCustomer(req.user.id, entry.customer_id) : null;
        res.json({ entry: customer ? entry : null, customer });
    } catch (err) { next(err); }
};

// ---------- month statement shared on WhatsApp from a computer ----------
// A WhatsApp link can only carry text, so the statement PDF is stored and the message carries its link.
// The file name is random (not guessable) and lives in a public bucket so the customer can open it without an account.
const STATEMENT_BUCKET = 'khata-statements';
const MAX_PDF_BYTES = 4 * 1024 * 1024;

const uploadPdf = async (bucket, path, buffer) => supabase.storage
    .from(bucket)
    .upload(path, buffer, { contentType: 'application/pdf', upsert: false });

/** POST /khata/statement { pdf: base64 } -> { url } */
export const uploadStatement = async (req, res, next) => {
    try {
        if (!supabase) return res.status(503).json({ detail: 'File storage is not set up on the server.' });
        const raw = String(req.body?.pdf || '').replace(/^data:application\/pdf;base64,/, '').replace(/\s+/g, '');
        const buffer = Buffer.from(raw, 'base64');
        if (buffer.length < 100 || buffer.length > MAX_PDF_BYTES) {
            return res.status(400).json({ detail: 'The statement PDF must be under 4 MB.' });
        }
        if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
            return res.status(400).json({ detail: 'That is not a PDF file.' });
        }
        const path = `${req.user.id}/${new Date().toISOString().slice(0, 7)}/${uuidv4()}.pdf`;

        let bucket = STATEMENT_BUCKET;
        let { error } = await uploadPdf(bucket, path, buffer);
        if (error && /not found|does not exist/i.test(error.message || '')) {
            // first statement ever: make the bucket, then try again
            await supabase.storage.createBucket(STATEMENT_BUCKET, { public: true, fileSizeLimit: MAX_PDF_BYTES }).catch(() => null);
            ({ error } = await uploadPdf(bucket, path, buffer));
        }
        if (error) {
            bucket = 'menu-item-images'; // the app's public bucket that always exists
            ({ error } = await uploadPdf(bucket, `khata-statements/${path}`, buffer));
            if (error) throw new Error(`Could not store the statement: ${error.message}`);
            const { data } = supabase.storage.from(bucket).getPublicUrl(`khata-statements/${path}`);
            return res.status(201).json({ url: data?.publicUrl || '' });
        }
        const { data } = supabase.storage.from(bucket).getPublicUrl(path);
        res.status(201).json({ url: data?.publicUrl || '' });
    } catch (err) { next(err); }
};

/**
 * GET /khata/year: Plan C's whole-year khata, every customer month by month across the plan year (the plan year starts
 * on the day the account was registered). Other plans: 403.
 */
export const getYear = async (req, res, next) => {
    try {
        const ent = PLANS_ENABLED ? await getEntitlements(req.user.id) : null;
        if (!ent || ent.khata_months !== 'year') {
            return res.status(403).json({ code: 'PLAN_FEATURE', feature: 'khata_year', detail: 'The whole-year khata is part of Plan C. Upgrade your plan to see it.' });
        }
        res.json(await Khata.yearSummary(req.user.id, khataMonths(ent)));
    } catch (err) { next(err); }
};
