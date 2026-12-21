import { SettingService } from './SettingService.js';

export const SettingController = {
  async index(req, res) {
    try {
      const [settings, groups] = await Promise.all([
        SettingService.getAllMap(),
        SettingService.getAllowedGroups(false)
      ]);
      return res.render('setting/index', {
        title: 'Settings & Groups — Bot Telegram',
        activePage: 'setting',
        settings,
        groups,
        message: req.query.msg || null,
        error: req.query.err || null
      });
    } catch (err) {
      return res.status(500).render('setting/index', {
        title: 'Settings & Groups — Bot Telegram',
        activePage: 'setting',
        settings: {},
        groups: [],
        error: err.message
      });
    }
  },

  async updateSettings(req, res) {
    try {
      const body = req.body;
      const keys = [
        'ai_model',
        'ai_system_prompt',
        'work_start_time',
        'work_end_time',
        'break_start_time',
        'break_end_time',
        'break_duration_minutes'
      ];
      for (const key of keys) {
        if (body[key] !== undefined) {
          await SettingService.set(key, String(body[key]).trim());
        }
      }
      await SettingService.set('ai_enabled', body.ai_enabled ? 'true' : 'false');
      await SettingService.set('ai_auto_reply_group', body.ai_auto_reply_group ? 'true' : 'false');
      await SettingService.set('group_access_only', body.group_access_only ? 'true' : 'false');

      return res.redirect('/setting?msg=Settings+updated');
    } catch (err) {
      return res.redirect(`/setting?err=${encodeURIComponent(err.message)}`);
    }
  },

  async toggleAi(req, res) {
    try {
      const enabled = String(req.body.enabled) === 'true' || req.body.enabled === true || req.body.enabled === '1';
      await SettingService.setAiEnabled(enabled);
      if (req.headers.accept && req.headers.accept.includes('application/json')) {
        return res.json({ ok: true, ai_enabled: enabled });
      }
      return res.redirect('/setting?msg=' + encodeURIComponent(`AI ${enabled ? 'enabled' : 'disabled'}`));
    } catch (err) {
      if (req.headers.accept && req.headers.accept.includes('application/json')) {
        return res.status(500).json({ ok: false, error: err.message });
      }
      return res.redirect(`/setting?err=${encodeURIComponent(err.message)}`);
    }
  },

  async addGroup(req, res) {
    try {
      const { chat_id, title, chat_type } = req.body;
      if (!chat_id) throw new Error('Chat ID is required');
      await SettingService.registerGroup({
        chatId: String(chat_id).trim(),
        title: String(title || 'Authorized Group').trim(),
        chatType: String(chat_type || 'supergroup').trim(),
        addedBy: req.session?.user?.telegram_user_id || null
      });
      return res.redirect('/setting?msg=Group+saved');
    } catch (err) {
      return res.redirect(`/setting?err=${encodeURIComponent(err.message)}`);
    }
  },

  async toggleGroup(req, res) {
    try {
      const { chatId } = req.params;
      const { field, value } = req.body;
      const boolVal = String(value) === '1' || String(value) === 'true';
      if (field === 'ai_enabled') {
        await SettingService.toggleGroupAi(chatId, boolVal);
      } else {
        await SettingService.toggleGroupActive(chatId, boolVal);
      }
      return res.redirect('/setting?msg=Group+updated');
    } catch (err) {
      return res.redirect(`/setting?err=${encodeURIComponent(err.message)}`);
    }
  },

  async updateGroupRtmp(req, res) {
    try {
      const { chatId } = req.params;
      await SettingService.setGroupRtmp(chatId, req.body.rtmp_url?.trim(), req.body.rtmp_key?.trim());
      return res.redirect('/setting?msg=Group+RTMP+updated');
    } catch (err) {
      return res.redirect(`/setting?err=${encodeURIComponent(err.message)}`);
    }
  },

  async deleteGroup(req, res) {
    try {
      await SettingService.removeGroup(req.params.chatId);
      return res.redirect('/setting?msg=Group+removed');
    } catch (err) {
      return res.redirect(`/setting?err=${encodeURIComponent(err.message)}`);
    }
  }
};
