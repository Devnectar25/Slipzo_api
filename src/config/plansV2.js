import { query, isPostgres } from './database.js';

// The three yearly plans (Plan A / B / C) that replace the old time plans and print packs.
//
// Applied with `npm run plans:migrate` (scripts/plans-migrate.js), each step once, recorded in schema_migrations.
// Nothing is deleted: the old plans are only archived (status 'archived'), so past purchases and the plans still
// running keep pointing at their rows. What each plan unlocks is in utils/planEntitlements.js.

const pg = () => isPostgres();

export const NEW_PLANS = [
    {
        id: 'plan_a',
        tier: 'plan_a',
        name: 'Plan A',
        price: 2500,
        description: 'For token-based shops: tea stalls, cafes, snack counters.',
        allowed_categories: ['token_based'],
        is_popular: false,
        sort_order: 1,
        features: [
            'For token-based shops only',
            'Daily billing history (today\'s bills)',
            'Monthly analysis on the dashboard',
            'Monthly revenue roll-up',
            'Customer care support'
        ]
    },
    {
        id: 'plan_b',
        tier: 'plan_b',
        name: 'Plan B',
        price: 7500,
        description: 'For every kind of shop, with stock, khata and GST.',
        allowed_categories: [],
        is_popular: true,
        sort_order: 2,
        features: [
            'For all shop types',
            'Monthly billing history',
            'Monthly & yearly analytics on the dashboard',
            'Stock management (inventory)',
            'Khata with monthly statements',
            'GST report (with download)',
            'Customer care support'
        ]
    },
    {
        id: 'plan_c',
        tier: 'plan_c',
        name: 'Plan C',
        price: 25000,
        description: 'Everything, for growing businesses with more than one branch.',
        allowed_categories: [],
        is_popular: false,
        sort_order: 3,
        features: [
            'For all shop types',
            'Yearly billing history (financial year)',
            'Yearly analytics on the dashboard',
            'Stock management (inventory)',
            'Khata with yearly statements',
            'Download all reports and PDFs',
            'GST reports',
            'Multi-branch',
            'Customer care support & maintenance',
            'Store & hardware support',
            'Technical support',
            'Minor enhancements'
        ]
    }
];

export const PLANS_MIGRATIONS = [
    {
        version: '2026_12_plans_001_tiers',
        run: async ({ log }) => {
            // what a plan unlocks (utils/planEntitlements.js) and which main categories may buy it ([] = all)
            for (const col of ['tier TEXT', 'allowed_categories TEXT']) {
                try {
                    await query(`ALTER TABLE plans ADD COLUMN ${pg() ? 'IF NOT EXISTS ' : ''}${col}`);
                } catch (e) {
                    if (!/exists|duplicate/i.test(e.message || '')) throw e;
                }
            }
            // the old plans stay for purchase history and the plans still running, but cannot be bought any more
            const old = await query(
                "UPDATE plans SET status = 'archived', is_popular = ?, updated_at = CURRENT_TIMESTAMP WHERE tier IS NULL AND status <> 'archived'",
                [pg() ? false : 0]
            );
            log(`old plans archived: ${old?.rowCount ?? old?.changes ?? 0}`);
            for (const p of NEW_PLANS) {
                await query(
                    `INSERT INTO plans (id, name, plan_type, duration_months, duration_label, prints_count, price, original_price,
                        description, features, is_popular, status, sort_order, tier, allowed_categories)
                     VALUES (?, ?, 'time', 12, '1 Year', 0, ?, NULL, ?, ?, ?, 'active', ?, ?, ?)
                     ON CONFLICT (id) DO NOTHING`,
                    [p.id, p.name, p.price, p.description, JSON.stringify(p.features), pg() ? p.is_popular : (p.is_popular ? 1 : 0),
                        p.sort_order, p.tier, JSON.stringify(p.allowed_categories)]
                );
            }
            log(`plans added: ${NEW_PLANS.map((p) => `${p.name} ₹${p.price}/year`).join(', ')}`);
        }
    },
    {
        // Plan C: branches. A branch is a shop of its own (its own account, so its menu, stock, bills, khata, templates
        // and staff stay apart), opened by the main owner. Only links are stored here; nothing existing changes.
        version: '2026_12_plans_002_branches',
        run: async () => {
            await query(`CREATE TABLE IF NOT EXISTS shop_branches (
                id TEXT PRIMARY KEY,
                owner_user_id TEXT NOT NULL,
                branch_user_id TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                status TEXT DEFAULT 'active',
                sort_order INTEGER DEFAULT 0,
                created_at ${pg() ? 'TIMESTAMP WITH TIME ZONE' : 'TEXT'} DEFAULT CURRENT_TIMESTAMP
            )`);
            await query('CREATE INDEX IF NOT EXISTS idx_shop_branches_owner ON shop_branches (owner_user_id)');
        }
    },
    {
        // Plan C: staff salaries across the main shop and its branches (models/Salary.js). New tables only.
        version: '2026_12_plans_003_salary',
        run: async () => {
            const T = pg() ? 'TIMESTAMP WITH TIME ZONE' : 'TEXT';
            const N = pg() ? 'NUMERIC(12,2)' : 'REAL';
            await query(`CREATE TABLE IF NOT EXISTS salary_employees (
                id TEXT PRIMARY KEY,
                owner_user_id TEXT NOT NULL,
                branch_id TEXT NOT NULL DEFAULT 'main',
                name TEXT NOT NULL,
                phone TEXT DEFAULT '',
                role TEXT DEFAULT '',
                pay_type TEXT NOT NULL DEFAULT 'monthly',
                amount ${N} NOT NULL DEFAULT 0,
                joining_date TEXT NOT NULL,
                left_date TEXT,
                status TEXT NOT NULL DEFAULT 'active',
                note TEXT DEFAULT '',
                created_at ${T} DEFAULT CURRENT_TIMESTAMP,
                updated_at ${T} DEFAULT CURRENT_TIMESTAMP
            )`);
            await query('CREATE INDEX IF NOT EXISTS idx_salary_employees_owner ON salary_employees (owner_user_id, branch_id)');
            // one row per employee and month: absent days (monthly salary) or days worked (daily wage)
            await query(`CREATE TABLE IF NOT EXISTS salary_months (
                employee_id TEXT NOT NULL,
                month TEXT NOT NULL,
                owner_user_id TEXT NOT NULL,
                absent_days ${N} DEFAULT 0,
                worked_days ${N} DEFAULT 0,
                note TEXT DEFAULT '',
                updated_at ${T} DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (employee_id, month)
            )`);
            // money given or held back: salary paid, advance, bonus, deduction
            await query(`CREATE TABLE IF NOT EXISTS salary_entries (
                id TEXT PRIMARY KEY,
                owner_user_id TEXT NOT NULL,
                employee_id TEXT NOT NULL,
                month TEXT NOT NULL,
                kind TEXT NOT NULL,
                amount ${N} NOT NULL,
                entry_date TEXT NOT NULL,
                mode TEXT DEFAULT 'cash',
                note TEXT DEFAULT '',
                created_at ${T} DEFAULT CURRENT_TIMESTAMP
            )`);
            await query('CREATE INDEX IF NOT EXISTS idx_salary_entries_month ON salary_entries (owner_user_id, month)');
            await query('CREATE INDEX IF NOT EXISTS idx_salary_entries_employee ON salary_entries (employee_id, month)');
        }
    },
    {
        // Plan C: daily attendance of the salary employees (present / absent / half day / paid leave / weekly off).
        // A month with attendance gives its days to the salary (models/Salary.js). New table only.
        version: '2026_12_plans_004_attendance',
        run: async () => {
            await query(`CREATE TABLE IF NOT EXISTS salary_attendance (
                employee_id TEXT NOT NULL,
                day TEXT NOT NULL,
                owner_user_id TEXT NOT NULL,
                status TEXT NOT NULL,
                updated_at ${pg() ? 'TIMESTAMP WITH TIME ZONE' : 'TEXT'} DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (employee_id, day)
            )`);
            await query('CREATE INDEX IF NOT EXISTS idx_salary_attendance_owner ON salary_attendance (owner_user_id, day)');
        }
    },
    {
        // every shop: its other expenses (rent, electricity, transport...), month by month (routes/expenseRoutes.js).
        // Kept per shop account, so a branch has its own. New table only.
        version: '2026_12_shop_005_expenses',
        run: async () => {
            await query(`CREATE TABLE IF NOT EXISTS shop_expenses (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                category TEXT NOT NULL,
                amount ${pg() ? 'NUMERIC(12,2)' : 'REAL'} NOT NULL,
                expense_date TEXT NOT NULL,
                mode TEXT DEFAULT 'cash',
                note TEXT DEFAULT '',
                created_by TEXT,
                created_at ${pg() ? 'TIMESTAMP WITH TIME ZONE' : 'TEXT'} DEFAULT CURRENT_TIMESTAMP,
                updated_at ${pg() ? 'TIMESTAMP WITH TIME ZONE' : 'TEXT'} DEFAULT CURRENT_TIMESTAMP
            )`);
            await query('CREATE INDEX IF NOT EXISTS idx_shop_expenses_user_date ON shop_expenses (user_id, expense_date)');
        }
    }
];

/** Applies the plan migrations not applied yet, in order, each once. dryRun: only says which would run. */
export async function runPlansMigrations({ dryRun = false, log = console.log } = {}) {
    await query(`CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at ${pg() ? 'TIMESTAMP WITH TIME ZONE' : 'TEXT'} DEFAULT CURRENT_TIMESTAMP)`);
    const done = new Set(((await query('SELECT version FROM schema_migrations')) || []).map((r) => r.version));
    const pending = PLANS_MIGRATIONS.filter((m) => !done.has(m.version));
    if (!pending.length) { log('plans: everything already applied'); return []; }
    for (const m of pending) {
        log(`${dryRun ? 'would apply' : 'applying'} ${m.version}`);
        if (dryRun) continue;
        await m.run({ log: (msg) => log(`  ${msg}`) });
        await query('INSERT INTO schema_migrations (version) VALUES (?)', [m.version]);
    }
    return pending.map((m) => m.version);
}
