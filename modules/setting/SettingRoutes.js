import { Router } from 'express';
import { SettingController } from './SettingController.js';
import { requireAuth } from '../auth/AuthMiddleware.js';

const router = Router();

router.use(requireAuth);
router.get('/', SettingController.index);
router.post('/update', SettingController.updateSettings);
router.post('/ai-toggle', SettingController.toggleAi);
router.post('/groups', SettingController.addGroup);
router.post('/groups/:chatId/toggle', SettingController.toggleGroup);
router.post('/groups/:chatId/rtmp', SettingController.updateGroupRtmp);
router.post('/groups/:chatId/delete', SettingController.deleteGroup);

export default router;
