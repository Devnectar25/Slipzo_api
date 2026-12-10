import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { initDatabase, queryOne } from './src/config/database.js';
import authRoutes from './src/routes/authRoutes.js';
import shopRoutes from './src/routes/shopRoutes.js';
import templateRoutes from './src/routes/templateRoutes.js';
import billRoutes from './src/routes/billRoutes.js';
import customerRoutes from './src/routes/customerRoutes.js';
import khataRoutes from './src/routes/khataRoutes.js';
import productRoutes from './src/routes/productRoutes.js';
import menuRoutes from './src/routes/menuRoutes.js';
import smallBusinessRoutes from './src/routes/smallBusinessRoutes.js';
import contactRoutes from './src/routes/contactRoutes.js';
import subscriptionRoutes from './src/routes/subscriptionRoutes.js';
import branchRoutes from './src/routes/branchRoutes.js';
import salaryRoutes from './src/routes/salaryRoutes.js';
import expenseRoutes from './src/routes/expenseRoutes.js';
import adminRoutes from './src/routes/adminRoutes.js';
import { shopTypesRouter, adminCatalogV2Router } from './src/routes/catalogV2Routes.js';
import restaurantRoutes from './src/routes/restaurantRoutes.js';
import pushRoutes from './src/routes/pushRoutes.js';
import notificationRoutes from './src/routes/notificationRoutes.js';
import { startPlanReminderTimer } from './src/services/planReminders.js';
import { getPublicPlans } from './src/controllers/planController.js';
import { errorHandler } from './src/middleware/errorHandler.js';
import errorRoutes from './src/routes/errorRoutes.js';
import { installServerErrorMonitor } from './src/services/errorMonitor.js';
import { isProduction, createCsrfOriginMiddleware } from './src/config/security.js';

// errors the server logs are kept for the admin panel's Error Monitor (grouped, with a count)
installServerErrorMonitor();

dotenv.config();

const app = express();
const PORT = process.env.PORT || 8000;

// Security middleware
app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));

// Rate limiting
// Behind Vercel/another proxy, req.ip is the proxy unless told to trust it; without this every user shares one rate limit
app.set('trust proxy', 1);

// CORS configuration (mounted before rate limiting so preflight OPTIONS and 429/403 responses still carry proper CORS headers)
const envOrigins = process.env.FRONTEND_URL
    ? process.env.FRONTEND_URL.split(',').map((url) => url.trim().replace(/\/+$/, '')).filter(Boolean)
    : [];

const allowedOrigins = Array.from(new Set([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'https://slipzo.vercel.app',
    'https://slipzo.in',
    'https://www.slipzo.in',
    'https://billqt.vercel.app',
    'https://billqt.com',
    'https://www.billqt.com',
    ...envOrigins
]));

// In production, restrict local origins to exact Capacitor WebView origins; allow localhost dev ports only in non-prod
const isLocalOrigin = (origin) => {
    if (origin === 'capacitor://localhost' || origin === 'ionic://localhost' || origin === 'http://localhost' || origin === 'https://localhost') {
        return true;
    }
    if (!isProduction()) {
        return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    }
    return false;
};

const corsOptions = {
    origin: (origin, callback) => {
        // No Origin header: same-origin requests, curl, server-to-server. Browsers always send one for cross-site calls.
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin) || isLocalOrigin(origin)) return callback(null, true);
        // Not an allowed site: answer without CORS headers so the browser blocks the page from reading the response
        return callback(null, false);
    },
    credentials: true,
    maxAge: 86400,
    optionsSuccessStatus: 204,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Cookie', 'X-Billqt-Branch', 'X-Requested-With', 'Accept']
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 1000,
    standardHeaders: true,
    legacyHeaders: false,
    message: { detail: 'Too many requests, please try again later.' }
});
app.use('/api', limiter);

// Compression
app.use(compression());

// Middleware
app.use(cookieParser());
app.use('/api', createCsrfOriginMiddleware(allowedOrigins, isLocalOrigin));
// Only the routes that receive photos (shop logo, menu item images, admin products) may send big bodies.
// Everything else is capped at 1 MB so one request cannot make the server hold tens of megabytes.
const BIG_BODY_PREFIXES = ['/api/shop', '/api/menu', '/api/admin', '/api/small-business', '/api/products'];
const bigJson = express.json({ limit: '50mb' });
const smallJson = express.json({ limit: '1mb' });
// the khata month statement PDF (shared on WhatsApp as a link): up to 4 MB, so about 5.5 MB as base64
const statementJson = express.json({ limit: '6mb' });
app.use((req, res, next) => (req.path === '/api/khata/statement' ? statementJson
    : BIG_BODY_PREFIXES.some((p) => req.path.startsWith(p)) ? bigJson : smallJson)(req, res, next));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Initialize database
console.log('🔧 Initializing database...');
initDatabase()
    .then(() => {
        console.log('✅ Database initialization complete');
    })
    .catch((error) => {
        console.warn('⚠️ Database initialization warning:', error.message || error);
    });

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/shop', shopRoutes);
app.use('/api/templates', templateRoutes);
app.use('/api/bills', billRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/khata', khataRoutes);
app.use('/api/products', productRoutes);
app.use('/api/menu', menuRoutes);
app.use('/api/small-business', smallBusinessRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/subscriptions', subscriptionRoutes);
app.use('/api/branches', branchRoutes);
app.use('/api/salary', salaryRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/shop-types', shopTypesRouter);
app.use('/api/admin', adminCatalogV2Router);
app.use('/api/admin', adminRoutes);
app.use('/api/restaurant', restaurantRoutes);
app.use('/api/tables', restaurantRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/errors', errorRoutes);
app.get('/api/plans', getPublicPlans);

// Root & Health check endpoints
app.get('/', (req, res) => {
    res.json({
        name: 'BillQT API Server',
        status: 'online',
        version: '1.0.0',
        health: '/api/health'
    });
});

app.get('/api', (req, res) => {
    res.json({
        name: 'BillQT API',
        status: 'healthy',
        timestamp: new Date().toISOString()
    });
});

app.get('/api/health', async (req, res) => {
    try {
        await queryOne('SELECT 1 AS ok');
        res.json({
            status: 'healthy',
            database: 'connected',
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        console.error('❌ Health check failed:', err.message);
        res.status(500).json({
            status: 'degraded',
            database: 'disconnected',
            timestamp: new Date().toISOString()
        });
    }
});

// Error handler
app.use(errorHandler);

if (!process.env.VERCEL) {
    app.listen(PORT, '0.0.0.0', () => {
        console.log(`🚀 BillQT backend running on http://127.0.0.1:${PORT}`);
        console.log(`📦 Environment: ${process.env.NODE_ENV || 'development'}`);
        console.log(`🔗 API URL: http://127.0.0.1:${PORT}/api`);
    });
    // daily plan reminders as push notifications (on Vercel, Vercel Cron calls /api/push/cron/plan-reminders instead)
    startPlanReminderTimer();
}

// Handle unhandled rejections
process.on('unhandledRejection', (err) => {
    console.error('❌ Unhandled rejection:', err);
});

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
    console.error('❌ Uncaught exception:', err);
});

export default app;