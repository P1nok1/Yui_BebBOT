import { query } from '../../db.js';

export const ModerationRepository = {
  async getSettings(chatId) {
    const rows = await query(
      'SELECT * FROM moderation_settings WHERE chat_id = ? LIMIT 1',
      [String(chatId)]
    );
    return rows[0] || null;
  },

  async upsertSettings(chatId, patch = {}, updatedBy = null) {
    const existing = await this.getSettings(chatId);
    const slowmodeSeconds = patch.slowmode_seconds ?? existing?.slowmode_seconds ?? 0;
    const antispamEnabled = patch.antispam_enabled ?? existing?.antispam_enabled ?? 0;
    const antispamKeywords = patch.antispam_keywords ?? existing?.antispam_keywords ?? null;
    const allowLinks = patch.allow_links ?? existing?.allow_links ?? 0;
    const logChatId = patch.log_chat_id !== undefined ? patch.log_chat_id : (existing?.log_chat_id ?? null);

    await query(
      `INSERT INTO moderation_settings
        (chat_id, slowmode_seconds, antispam_enabled, antispam_keywords, allow_links, log_chat_id, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        slowmode_seconds = VALUES(slowmode_seconds),
        antispam_enabled = VALUES(antispam_enabled),
        antispam_keywords = VALUES(antispam_keywords),
        allow_links = VALUES(allow_links),
        log_chat_id = VALUES(log_chat_id),
        updated_by = VALUES(updated_by)`,
      [
        String(chatId),
        Number(slowmodeSeconds),
        antispamEnabled ? 1 : 0,
        antispamKeywords,
        allowLinks ? 1 : 0,
        logChatId ? String(logChatId) : null,
        updatedBy ? String(updatedBy) : null
      ]
    );
    return this.getSettings(chatId);
  },

  async findUserByUsername(chatId, username) {
    const clean = String(username || '').replace(/^@/, '').trim().toLowerCase();
    if (!clean) return null;
    const rows = await query(
      `SELECT sender_id AS id, sender_name AS name, sender_username AS username
       FROM chat_logs
       WHERE chat_id = ? AND LOWER(sender_username) = ? AND sender_id IS NOT NULL
       ORDER BY created_at DESC
       LIMIT 1`,
      [String(chatId), clean]
    );
    return rows[0] || null;
  },

  async logAction({
    chatId,
    action,
    actorId = null,
    actorName = null,
    targetId = null,
    targetName = null,
    targetUsername = null,
    durationSeconds = null,
    reason = null,
    messageId = null
  }) {
    const result = await query(
      `INSERT INTO moderation_logs
        (chat_id, action, actor_id, actor_name, target_id, target_name, target_username, duration_seconds, reason, message_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(chatId),
        action,
        actorId ? String(actorId) : null,
        actorName,
        targetId ? String(targetId) : null,
        targetName,
        targetUsername,
        durationSeconds != null ? Number(durationSeconds) : null,
        reason,
        messageId ? String(messageId) : null
      ]
    );
    return result.insertId;
  },

  async createSpamReport({
    chatId,
    messageId,
    reportedUserId = null,
    reportedUsername = null,
    reportedName = null,
    reporterId,
    reporterUsername = null,
    reporterName = null,
    reason = null
  }) {
    const result = await query(
      `INSERT INTO spam_reports
        (chat_id, message_id, reported_user_id, reported_username, reported_name, reporter_id, reporter_username, reporter_name, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(chatId),
        String(messageId),
        reportedUserId ? String(reportedUserId) : null,
        reportedUsername,
        reportedName,
        String(reporterId),
        reporterUsername,
        reporterName,
        reason
      ]
    );
    return result.insertId;
  },

  async getRecentLogs(chatId, limit = 20) {
    if (!chatId) {
      return query(
        `SELECT * FROM moderation_logs ORDER BY created_at DESC LIMIT ?`,
        [Number(limit)]
      );
    }
    return query(
      `SELECT * FROM moderation_logs WHERE chat_id = ? ORDER BY created_at DESC LIMIT ?`,
      [String(chatId), Number(limit)]
    );
  },

  async getRecentChatMembers(chatId, limit = 50) {
    if (!chatId) return [];
    return query(
      `SELECT
         sender_id AS user_id,
         MAX(sender_name) AS full_name,
         MAX(sender_username) AS username,
         MAX(created_at) AS last_seen
       FROM chat_logs
       WHERE chat_id = ? AND sender_id IS NOT NULL AND direction = 'incoming'
       GROUP BY sender_id
       ORDER BY last_seen DESC
       LIMIT ?`,
      [String(chatId), Number(limit)]
    );
  }
};
