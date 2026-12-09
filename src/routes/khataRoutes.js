import express from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { requireFeature } from '../utils/planEntitlements.js';
import { getMonth, getYear, createCustomer, getCustomer, updateCustomer, deleteCustomer, addEntry, deleteEntry, getBillEntry, uploadStatement } from '../controllers/khataController.js';

const router = express.Router();

router.use(authMiddleware);
// khata is part of Plan B and Plan C only (utils/planEntitlements.js)
router.use(requireFeature('khata'));

router.get('/', getMonth);
router.get('/year', getYear);
router.post('/customers', createCustomer);
router.get('/customers/:id', getCustomer);
router.put('/customers/:id', updateCustomer);
router.delete('/customers/:id', deleteCustomer);
router.post('/customers/:id/entries', addEntry);
router.delete('/entries/:entryId', deleteEntry);
router.get('/bills/:billId', getBillEntry);
router.post('/statement', uploadStatement);

export default router;
