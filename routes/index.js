import { Router } from 'express';
import authRoutes from '../modules/auth/AuthRoutes.js';
import settingRoutes from '../modules/setting/SettingRoutes.js';
import hrisRoutes from '../modules/hris/HrisRoutes.js';
import chatRoutes from '../modules/chat/ChatRoutes.js';
import moderationRoutes from '../modules/moderation/ModerationRoutes.js';
import { requireAuth, requireLocalhostOnly, requireLocalhostOrAuth } from '../modules/auth/AuthMiddleware.js';
import { SettingService } from '../modules/setting/SettingService.js';
import { HrisService, getLocalDateStr } from '../modules/hris/HrisService.js';
import { ChatService } from '../modules/chat/ChatService.js';
import { MediaRepository } from '../modules/media/MediaRepository.js';
import { MusicService } from '../modules/music/MusicService.js';
import { VoiceWorkerClient } from '../modules/music/VoiceWorkerClient.js';
import { BotService } from '../modules/bot/BotService.js';

const router = Router();

router.get('/health', async (_req, res) => {
  const voiceHealth = await VoiceWorkerClient.health();
  return res.json({
    ok: true,
    bot: BotService.getStatus(),
    voiceWorker: voiceHealth,
    uptimeSeconds: Math.round(process.uptime())
  });
});

// Internal music callbacks
router.post('/api/music/stream-ended', requireLocalhostOnly, async (req, res) => {
  try {
    const { chat_id, reason } = req.body || {};
    if (!chat_id) return res.status(400).json({ ok: false, error: 'chat_id is required' });
    const result = await MusicService.handleStreamEnded(chat_id, reason || 'stream_end');
    return res.json({ ok: true, result });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

router.get('/api/music/debug', requireLocalhostOrAuth, async (_req, res) => {
  try {
    const data = await MusicService.getDebugState();
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

// Feature routers
router.use('/auth', authRoutes);
router.use('/setting', settingRoutes);
router.use('/hris', hrisRoutes);
router.use('/chat', chatRoutes);
router.use('/moderation', moderationRoutes);

// Admin Dashboard
router.get('/', requireAuth, async (_req, res) => {
  try {
    const today = getLocalDateStr();
    const [aiEnabled, groups, employees, todayAttendance, totalChats, recentMedia, voiceHealth] = await Promise.all([
      SettingService.isAiEnabled(),
      SettingService.getAllowedGroups(true),
      HrisService.getAllEmployees(),
      HrisService.getDailyRecap(today),
      ChatService.countLogs(),
      MediaRepository.getRecentLogs(8),
      VoiceWorkerClient.health()
    ]);

    return res.render('dashboard', {
      title: 'Dashboard — Bot Telegram Admin',
      activePage: 'dashboard',
      bot: BotService.getStatus(),
      aiEnabled,
      stats: {
        activeGroups: groups.length,
        totalEmployees: employees.length,
        todayAttendance: todayAttendance.length,
        totalChats
      },
      today,
      recentMedia,
      voiceHealth
    });
  } catch (err) {
    return res.status(500).render('dashboard', {
      title: 'Dashboard — Bot Telegram Admin',
      activePage: 'dashboard',
      bot: BotService.getStatus(),
      aiEnabled: false,
      stats: { activeGroups: 0, totalEmployees: 0, todayAttendance: 0, totalChats: 0 },
      today: getLocalDateStr(),
      recentMedia: [],
      voiceHealth: { ready: false },
      error: err.message
    });
  }
});

export default router;
