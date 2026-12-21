import { Router } from 'express';
import { HrisController } from './HrisController.js';
import { requireAuth } from '../auth/AuthMiddleware.js';

const router = Router();

router.use(requireAuth);
router.get('/', HrisController.index);
router.get('/export', HrisController.exportCsv);
router.post('/employees', HrisController.createEmployee);
router.post('/employees/:id/update', HrisController.updateEmployee);
router.post('/employees/:id/delete', HrisController.deleteEmployee);
router.post('/attendance', HrisController.manualAttendance);

export default router;
