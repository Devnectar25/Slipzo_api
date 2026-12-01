// Feature switches for the backend (same as the app's Slipzo/src/lib/features.js).
//
// PRICING_ENABLED - plans, payments and print credits.
// TEMPORARILY OFF so shops can use Slipzen without paying: finishing setup does not need a plan, printing does not
// need or use print credits, and no plan / print reminders are sent.
// To switch it back on: set PRICING_ENABLED=true in Slipzo_api/.env (and on Vercel) and restart.
export const PRICING_ENABLED = String(process.env.PRICING_ENABLED ?? 'false').trim().toLowerCase() === 'true';
