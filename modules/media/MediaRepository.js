import { query } from '../../db.js';

export const MediaRepository = {
  async createLog({ chatId, requestedBy = null, mediaType, sourceUrl = null, title = null, status = 'processing' }) {
    const result = await query(
      `INSERT INTO media_logs (chat_id, requested_by, media_type, source_url, title, status)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [String(chatId), requestedBy ? String(requestedBy) : null, mediaType, sourceUrl, title, status]
    );
    return result.insertId;
  },

  async updateLogStatus(id, status, errorMessage = null, title = null) {
    if (!id) return;
    if (title !== null) {
      await query(
        'UPDATE media_logs SET status = ?, error_message = ?, title = ? WHERE id = ?',
        [status, errorMessage, title, id]
      );
    } else {
      await query(
        'UPDATE media_logs SET status = ?, error_message = ? WHERE id = ?',
        [status, errorMessage, id]
      );
    }
  },

  async getRecentLogs(limit = 20) {
    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
    return query(`SELECT * FROM media_logs ORDER BY id DESC LIMIT ${safeLimit}`);
  }
};
