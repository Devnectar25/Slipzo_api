// Payment modes a shop can accept. The shop picks which ones show on its bills (Shop profile).
// Keep this list in step with the app's src/lib/paymentModes.js.
export const PAYMENT_MODES = ['Cash', 'UPI', 'Card', 'Credit'];

const canonical = (value) => PAYMENT_MODES.find((m) => m.toLowerCase() === String(value || '').trim().toLowerCase()) || null;

/** ["upi", "Cash"] or "Cash,UPI" -> ["Cash", "UPI"] (known modes only, in the standard order). Empty -> all modes. */
export const parsePaymentModes = (value) => {
    let list = value;
    if (typeof list === 'string') {
        const raw = list.trim();
        if (raw.startsWith('[')) {
            try { list = JSON.parse(raw); } catch (_) { list = raw.split(','); }
        } else {
            list = raw.split(',');
        }
    }
    if (!Array.isArray(list)) return [...PAYMENT_MODES];
    const picked = new Set(list.map(canonical).filter(Boolean));
    const ordered = PAYMENT_MODES.filter((m) => picked.has(m));
    return ordered.length ? ordered : [...PAYMENT_MODES];
};

// ---------- Split payment: one bill paid several ways ----------
// Saved in payment_mode as "Cash 2000 + UPI 3000" (the app's src/lib/paymentModes.js writes it).
// a coupon / voucher only appears as a part of a split
const splitMode = (v) => canonical(v) || (/^coupon$/i.test(String(v || '').trim()) ? 'Coupon' : null);
const SPLIT_PART = /^\s*(Cash|UPI|Card|Credit|Coupon)\s*(?:\u20b9|Rs\.?)?\s*([\d,]+(?:\.\d+)?)\s*$/i;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** "Cash 2000 + UPI 3000" -> [{ mode: "Cash", amount: 2000 }, { mode: "UPI", amount: 3000 }]; anything else -> null */
export const parseSplitPayment = (value) => {
    const text = String(value || '');
    if (!text.includes('+')) return null;
    const parts = text.split('+').map((piece) => {
        const m = piece.match(SPLIT_PART);
        return m ? { mode: splitMode(m[1]), amount: round2(m[2].replace(/,/g, '')) } : null;
    });
    return parts.length >= 2 && parts.every(Boolean) ? parts : null;
};

/**
 * Rows of { name, n, amt } grouped by the raw payment_mode -> the same rows by mode, a split bill's parts going to
 * their own modes (its count goes to each mode it used).
 */
export const foldPaymentRows = (rows) => {
    const byMode = new Map();
    const add = (name, n, amt) => {
        const r = byMode.get(name) || { name, n: 0, amt: 0 };
        r.n += n; r.amt += amt;
        byMode.set(name, r);
    };
    for (const row of rows || []) {
        const n = Number(row.n) || 0;
        const parts = parseSplitPayment(row.name);
        if (parts) parts.forEach((p) => add(p.mode, n, p.amount * n));
        else add(row.name || 'Cash', n, Number(row.amt) || 0);
    }
    return [...byMode.values()].sort((a, b) => b.n - a.n);
};

/**
 * Split payment (part cash, part UPI, a coupon...) on this shop's bills: on unless the owner turned it off.
 * Kept in payment_modes as an extra "NoSplit" entry (no entry = on), so older shops keep it on.
 */
export const splitPaymentOn = (value) => !/(^|[\s,"\[])nosplit($|[\s,"\]])/i.test(Array.isArray(value) ? value.join(',') : String(value || ''));

/** the default mode, always one of the shop's modes */
export const pickDefaultPaymentMode = (value, modes, splitOn = false) => {
    // "Split" (Split / Coupon) can be the default too, while the shop offers it
    if (splitOn && /^\s*split\s*$/i.test(String(value || ''))) return 'Split';
    const m = canonical(value);
    return m && modes.includes(m) ? m : modes[0];
};

// ---------- UPI ID (VPA) for the shop's payment QR code ----------
// name@bank: 2-256 letters, digits, dot, dash or underscore, then @ and the bank handle
const UPI_RE = /^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,63}$/;

/** " Shop@OKAXIS " -> "shop@okaxis"; empty stays "" */
export const normalizeUpiId = (value) => String(value ?? '').trim().toLowerCase();

export const isValidUpiId = (value) => UPI_RE.test(normalizeUpiId(value));

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });

/**
 * Payment settings from a request body (sign up or shop profile), merged with the shop's current ones.
 * Returns only the columns to save. A UPI ID that is filled in must be valid; choosing UPI without a UPI ID
 * is allowed (the bill then asks for it).
 */
export const paymentFieldsFromBody = (body = {}, current = null) => {
    const touched = body.payment_modes !== undefined || body.default_payment_mode !== undefined || body.upi_id !== undefined || body.split_payment !== undefined;
    if (!touched) return {};
    const modes = body.payment_modes !== undefined ? parsePaymentModes(body.payment_modes) : (current?.payment_modes || [...PAYMENT_MODES]);
    const splitOn = body.split_payment !== undefined
        ? !(body.split_payment === false || body.split_payment === 0 || /^(0|false|off|no)$/i.test(String(body.split_payment)))
        : (current ? current.split_payment !== 0 : true);
    const fields = {
        // split payment off: an extra "NoSplit" entry (see splitPaymentOn)
        payment_modes: modes.join(',') + (splitOn ? '' : ',NoSplit'),
        default_payment_mode: pickDefaultPaymentMode(
            body.default_payment_mode !== undefined ? body.default_payment_mode : current?.default_payment_mode,
            modes,
            splitOn
        )
    };
    if (body.upi_id !== undefined) {
        const upi = normalizeUpiId(body.upi_id);
        if (upi && !isValidUpiId(upi)) throw badRequest('Please enter a valid UPI ID, for example yourname@okaxis');
        fields.upi_id = upi;
    }
    return fields;
};
