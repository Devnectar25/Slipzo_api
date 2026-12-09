import express from 'express';
import {
    getMenuItems,
    getCatalogItems,
    createMenuItem,
    updateMenuItem,
    deleteMenuItem,
    clearUserMenu,
    lookupByBarcode,
    adjustStock,
    getStockHistory,
    getInventorySummary
} from '../controllers/menuController.js';
import { authMiddleware } from '../middleware/auth.js';
import { requirePlan, requireFeature } from '../utils/planEntitlements.js';

const router = express.Router();

router.use(authMiddleware);
router.use(requirePlan({ reads: true }));

router.get('/', getMenuItems);
router.get('/catalog', getCatalogItems);
router.get('/barcode/:barcode', lookupByBarcode);
// stock management is part of Plan B and Plan C (utils/planEntitlements.js)
router.get('/inventory/summary', requireFeature('inventory'), getInventorySummary);
router.get('/:id/stock', requireFeature('inventory'), getStockHistory);
router.post('/:id/stock', requireFeature('inventory'), adjustStock);
router.post('/', createMenuItem);
router.put('/:id', updateMenuItem);
router.delete('/:id', deleteMenuItem);
router.delete('/', clearUserMenu);

export default router;
