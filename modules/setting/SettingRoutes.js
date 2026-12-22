import { Router } from 'express';
import { SettingController } from './SettingController.js';
import { requireAuth, requireAdmin } from '../auth/AuthMiddleware.js';

const router = Router();

router.use(requireAuth);
router.get('/', SettingController.index);
router.post('/update', SettingController.updateSettings);
router.post('/ai-toggle', SettingController.toggleAi);
router.post('/groups', SettingController.addGroup);
router.post('/groups/:chatId/toggle', SettingController.toggleGroup);
router.post('/groups/:chatId/rtmp', SettingController.updateGroupRtmp);
router.post('/groups/:chatId/delete', SettingController.deleteGroup);

// Bot Response Settings (admin only)
router.get('/responses', requireAdmin, SettingController.responseSettings);
router.post('/responses', requireAdmin, SettingController.updateResponseMode);

export default router;
