import { query } from '../../db.js';

export const SettingRepository = {
  async getAllSettings() {
    return query('SELECT setting_key, setting_value, description, updated_at FROM settings ORDER BY setting_key ASC');
  },

  async getSetting(key) {
    const rows = await query('SELECT setting_value FROM settings WHERE setting_key = ? LIMIT 1', [key]);
    return rows.length > 0 ? rows[0].setting_value : null;
  },

  async upsertSetting(key, value, description = null) {
    await query(
      `INSERT INTO settings (setting_key, setting_value, description)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         setting_value = VALUES(setting_value),
         description = COALESCE(VALUES(description), description)`,
      [key, String(value), description]
    );
  },

  async getAllowedGroups(activeOnly = false) {
    const sql = activeOnly
      ? 'SELECT * FROM allowed_groups WHERE is_active = 1 ORDER BY updated_at DESC'
      : 'SELECT * FROM allowed_groups ORDER BY updated_at DESC';
    return query(sql);
  },

  async getGroupByChatId(chatId) {
    const rows = await query('SELECT * FROM allowed_groups WHERE chat_id = ? LIMIT 1', [String(chatId)]);
    return rows[0] || null;
  },

  async upsertGroup({ chatId, title, chatType = 'supergroup', addedBy = null, isActive = 1, aiEnabled = 1 }) {
    await query(
      `INSERT INTO allowed_groups (chat_id, title, chat_type, added_by, is_active, ai_enabled)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         title = VALUES(title),
         chat_type = VALUES(chat_type),
         is_active = VALUES(is_active)`,
      [String(chatId), title || 'Untitled Group', chatType, addedBy ? String(addedBy) : null, isActive ? 1 : 0, aiEnabled ? 1 : 0]
    );
    return this.getGroupByChatId(chatId);
  },

  async updateGroupAi(chatId, enabled) {
    await query('UPDATE allowed_groups SET ai_enabled = ? WHERE chat_id = ?', [enabled ? 1 : 0, String(chatId)]);
    return this.getGroupByChatId(chatId);
  },

  async updateGroupMentionOnly(chatId, mentionOnly) {
    await query('UPDATE allowed_groups SET mention_only = ? WHERE chat_id = ?', [mentionOnly ? 1 : 0, String(chatId)]);
    return this.getGroupByChatId(chatId);
  },

  async updateGroupActive(chatId, isActive) {
    await query('UPDATE allowed_groups SET is_active = ? WHERE chat_id = ?', [isActive ? 1 : 0, String(chatId)]);
    return this.getGroupByChatId(chatId);
  },

  async updateGroupRtmp(chatId, rtmpUrl, rtmpKey) {
    await query('UPDATE allowed_groups SET rtmp_url = ?, rtmp_key = ? WHERE chat_id = ?', [
      rtmpUrl || null,
      rtmpKey || null,
      String(chatId)
    ]);
    return this.getGroupByChatId(chatId);
  },

  async deleteGroup(chatId) {
    await query('DELETE FROM allowed_groups WHERE chat_id = ?', [String(chatId)]);
  }
};
