import { Router } from 'express';
import { requireAuth } from '../auth/AuthMiddleware.js';
import { ModerationController } from './ModerationController.js';

const router = Router();

router.use(requireAuth);
router.get('/', ModerationController.index);
router.post('/action', ModerationController.executeAction);

export default router;
