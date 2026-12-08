import express from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { getMonth, createCustomer, getCustomer, updateCustomer, deleteCustomer, addEntry, deleteEntry, getBillEntry, uploadStatement } from '../controllers/khataController.js';

const router = express.Router();

router.use(authMiddleware);

router.get('/', getMonth);
router.post('/customers', createCustomer);
router.get('/customers/:id', getCustomer);
router.put('/customers/:id', updateCustomer);
router.delete('/customers/:id', deleteCustomer);
router.post('/customers/:id/entries', addEntry);
router.delete('/entries/:entryId', deleteEntry);
router.get('/bills/:billId', getBillEntry);
router.post('/statement', uploadStatement);

export default router;
