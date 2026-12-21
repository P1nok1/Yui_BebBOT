import { ChatRepository } from './ChatRepository.js';

let liveBotGetter = () => null;

export function setBotInstanceGetter(fn) {
  liveBotGetter = fn;
}

export const ChatService = {
  async logMessage(payload) {
    return ChatRepository.insertLog(payload);
  },

  async getLogs(filters) {
    return ChatRepository.getLogs(filters);
  },

  async getDistinctChats() {
    return ChatRepository.getDistinctChats();
  },

  async getRecentContext(chatId, limit = 6) {
    return ChatRepository.getRecentContext(chatId, limit);
  },

  async countLogs() {
    return ChatRepository.countLogs();
  },

  async sendReply({ chatId, text, replyToMessageId = null, senderName = 'Admin Panel' }) {
    const bot = liveBotGetter();
    if (!bot) throw new Error('Telegram bot is not running.');
    if (!chatId || !text) throw new Error('Chat ID and message text are required.');

    const opts = {};
    if (replyToMessageId) opts.reply_to_message_id = Number(replyToMessageId);
    const sent = await bot.telegram.sendMessage(String(chatId), String(text), opts);

    await ChatRepository.insertLog({
      chatId,
      chatTitle: sent.chat?.title || sent.chat?.username || String(chatId),
      messageId: sent.message_id,
      senderName,
      direction: 'outgoing',
      messageText: String(text)
    });
    return sent;
  },

  async forwardMessage({ fromChatId, messageId, toChatId }) {
    const bot = liveBotGetter();
    if (!bot) throw new Error('Telegram bot is not running.');
    if (!fromChatId || !messageId || !toChatId) {
      throw new Error('Source chat ID, message ID, and target chat ID are required.');
    }

    const sent = await bot.telegram.forwardMessage(String(toChatId), String(fromChatId), Number(messageId));
    await ChatRepository.insertLog({
      chatId: toChatId,
      chatTitle: sent.chat?.title || sent.chat?.username || String(toChatId),
      messageId: sent.message_id,
      senderName: 'Forward',
      direction: 'forwarded',
      messageText: sent.text || sent.caption || `[Forwarded message #${messageId}]`,
      forwardedFromChatId: fromChatId
    });
    return sent;
  }
};
