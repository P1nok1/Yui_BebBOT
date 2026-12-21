import { query } from '../../db.js';

export const ChatRepository = {
  async insertLog({
    chatId,
    chatTitle = null,
    messageId = null,
    senderId = null,
    senderName = null,
    senderUsername = null,
    direction = 'incoming',
    isAiReply = 0,
    messageText = '',
    forwardedFromChatId = null
  }) {
    const result = await query(
      `INSERT INTO chat_logs
        (chat_id, chat_title, message_id, sender_id, sender_name, sender_username, direction, is_ai_reply, message_text, forwarded_from_chat_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(chatId),
        chatTitle,
        messageId ? String(messageId) : null,
        senderId ? String(senderId) : null,
        senderName,
        senderUsername,
        direction,
        isAiReply ? 1 : 0,
        messageText,
        forwardedFromChatId ? String(forwardedFromChatId) : null
      ]
    );
    return result.insertId;
  },

  async getLogs({ chatId = null, limit = 100 } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    if (chatId) {
      return query(
        `SELECT * FROM chat_logs WHERE chat_id = ? ORDER BY created_at DESC, id DESC LIMIT ${safeLimit}`,
        [String(chatId)]
      );
    }
    return query(`SELECT * FROM chat_logs ORDER BY created_at DESC, id DESC LIMIT ${safeLimit}`);
  },

  async getRecentContext(chatId, limit = 6) {
    const safeLimit = Math.min(Math.max(Number(limit) || 6, 1), 20);
    const rows = await query(
      `SELECT direction, is_ai_reply, sender_name, message_text
       FROM chat_logs
       WHERE chat_id = ? AND message_text IS NOT NULL AND message_text != ''
       ORDER BY id DESC
       LIMIT ${safeLimit}`,
      [String(chatId)]
    );
    return rows.reverse();
  },

  async getDistinctChats() {
    return query(
      `SELECT chat_id, MAX(chat_title) AS chat_title, COUNT(*) AS message_count, MAX(created_at) AS last_message_at
       FROM chat_logs
       GROUP BY chat_id
       ORDER BY last_message_at DESC`
    );
  },

  async countLogs() {
    const rows = await query('SELECT COUNT(*) AS cnt FROM chat_logs');
    return rows[0]?.cnt || 0;
  }
};
