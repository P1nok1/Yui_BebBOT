import { SettingRepository } from './SettingRepository.js';

function parseBool(value, fallback = false) {
  if (value === null || value === undefined) return fallback;
  return ['true', '1', 'yes', 'on'].includes(String(value).toLowerCase());
}

export const SettingService = {
  async getAllMap() {
    const rows = await SettingRepository.getAllSettings();
    const map = {};
    for (const row of rows) {
      map[row.setting_key] = row.setting_value;
    }
    return map;
  },

  async getAllList() {
    return SettingRepository.getAllSettings();
  },

  async get(key, fallback = null) {
    const val = await SettingRepository.getSetting(key);
    return val !== null ? val : fallback;
  },

  async getBool(key, fallback = false) {
    const val = await SettingRepository.getSetting(key);
    return parseBool(val, fallback);
  },

  async set(key, value, description = null) {
    await SettingRepository.upsertSetting(key, value, description);
  },

  async isAiEnabled(chatId = null) {
    const globalEnabled = await this.getBool('ai_enabled', true);
    if (!globalEnabled) return false;
    if (!chatId) return true;

    const group = await SettingRepository.getGroupByChatId(chatId);
    if (!group) return globalEnabled;
    return Number(group.ai_enabled) === 1;
  },

  async setAiEnabled(enabled, chatId = null) {
    if (chatId) {
      const group = await SettingRepository.getGroupByChatId(chatId);
      if (group) {
        return SettingRepository.updateGroupAi(chatId, enabled);
      }
    }
    await SettingRepository.upsertSetting('ai_enabled', enabled ? 'true' : 'false');
    return { ai_enabled: enabled };
  },

  async getWorkSchedule() {
    const map = await this.getAllMap();
    return {
      workStartTime: map.work_start_time || '09:00',
      workEndTime: map.work_end_time || '17:00',
      breakStartTime: map.break_start_time || '12:00',
      breakEndTime: map.break_end_time || '13:00',
      breakDurationMinutes: Number(map.break_duration_minutes || 60)
    };
  },

  async getAllowedGroups(activeOnly = false) {
    return SettingRepository.getAllowedGroups(activeOnly);
  },

  async getGroupByChatId(chatId) {
    return SettingRepository.getGroupByChatId(chatId);
  },

  async registerGroup(payload) {
    return SettingRepository.upsertGroup(payload);
  },

  async toggleGroupActive(chatId, isActive) {
    return SettingRepository.updateGroupActive(chatId, isActive);
  },

  async toggleGroupAi(chatId, enabled) {
    return SettingRepository.updateGroupAi(chatId, enabled);
  },

  async isMentionOnly(chatId) {
    if (!chatId) return false;
    const group = await SettingRepository.getGroupByChatId(chatId);
    if (!group) return false;
    return Number(group.mention_only) === 1;
  },

  async setGroupMentionOnly(chatId, mentionOnly) {
    const group = await SettingRepository.getGroupByChatId(chatId);
    if (!group) {
      throw new Error('Selected Telegram group was not found.');
    }
    return SettingRepository.updateGroupMentionOnly(chatId, mentionOnly);
  },

  async setGroupRtmp(chatId, rtmpUrl, rtmpKey) {
    return SettingRepository.updateGroupRtmp(chatId, rtmpUrl, rtmpKey);
  },

  async removeGroup(chatId) {
    return SettingRepository.deleteGroup(chatId);
  },

  isValidTime(hhmm) {
    return /^\d{2}:\d{2}$/.test(String(hhmm || '').trim());
  }
};
