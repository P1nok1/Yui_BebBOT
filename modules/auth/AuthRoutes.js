import { Router } from 'express';
import { AuthController } from './AuthController.js';

const router = Router();

router.get('/login', AuthController.renderLogin);
router.post('/login', AuthController.login);
router.post('/logout', AuthController.logout);
router.get('/logout', AuthController.logout);

export default router;
