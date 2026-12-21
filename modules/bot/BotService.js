import { Telegraf } from 'telegraf';
import { createGroupGateMiddleware } from './BotMiddleware.js';
import { registerBotHandlers } from './BotHandlers.js';
import { setBotInstanceGetter } from '../chat/ChatService.js';
import { setMusicNotifier } from '../music/MusicService.js';

let botInstance = null;
let botInfo = null;

export const BotService = {
  getToken() {
    return (process.env.BOT_TELEGRAM || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  },

  getBot() {
    return botInstance;
  },

  getStatus() {
    return {
      running: Boolean(botInstance),
      username: botInfo?.username || null,
      id: botInfo?.id || null
    };
  },

  async start() {
    const token = this.getToken();
    if (!token) {
      console.warn('[Bot] BOT_TELEGRAM token is missing in .env. Skipping bot startup.');
      return null;
    }

    botInstance = new Telegraf(token);
    botInstance.use(createGroupGateMiddleware());
    registerBotHandlers(botInstance);
    setBotInstanceGetter(() => botInstance);
    setMusicNotifier((chatId, text) => botInstance.telegram.sendMessage(String(chatId), text));

    botInstance.catch((err) => {
      console.error('[Bot] Unhandled error:', err.message);
    });

    botInfo = await botInstance.telegram.getMe();
    await botInstance.launch({
      allowedUpdates: ['message', 'callback_query', 'my_chat_member', 'chat_member']
    });
    console.log(`[Bot] Running as @${botInfo.username} (ID: ${botInfo.id})`);
    return botInstance;
  },

  async stop(signal = 'SIGTERM') {
    if (botInstance) {
      botInstance.stop(signal);
      botInstance = null;
    }
  }
};
