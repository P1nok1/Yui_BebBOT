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
  },

  async responseSettings(req, res) {
    try {
      const groups = await SettingService.getAllowedGroups(false);
      const selectedChatId = String(req.query.chat_id || groups[0]?.chat_id || '');
      const selectedGroup = groups.find((g) => String(g.chat_id) === selectedChatId) || null;
      const globalAutoReply = await SettingService.getBool('ai_auto_reply_group', true);

      return res.render('setting/responses', {
        title: 'Bot Response Settings — Bot Telegram Admin',
        activePage: 'responses',
        groups,
        selectedChatId,
        selectedGroup,
        globalAutoReply,
        message: req.query.msg || null,
        error: req.query.err || null
      });
    } catch (err) {
      return res.status(500).render('setting/responses', {
        title: 'Bot Response Settings — Bot Telegram Admin',
        activePage: 'responses',
        groups: [],
        selectedChatId: '',
        selectedGroup: null,
        globalAutoReply: true,
        error: err.message
      });
    }
  },

  async updateResponseMode(req, res) {
    const chatId = String(req.body.chat_id || '').trim();
    const redirectBase = chatId
      ? `/setting/responses?chat_id=${encodeURIComponent(chatId)}`
      : '/setting/responses';

    try {
      if (!chatId) throw new Error('Please select a Telegram group.');

      const rawMode = String(req.body.mention_only ?? '').toLowerCase();
      const mentionOnly = rawMode === '1' || rawMode === 'true' || rawMode === 'on';
      const updated = await SettingService.setGroupMentionOnly(chatId, mentionOnly);
      const modeLabel = mentionOnly ? 'MENTION ONLY — ON' : 'AUTO REPLY — OFF';

      if (req.headers.accept && req.headers.accept.includes('application/json')) {
        return res.json({
          ok: true,
          chat_id: updated.chat_id,
          mention_only: Number(updated.mention_only) === 1,
          updated_at: updated.updated_at,
          modeLabel
        });
      }

      return res.redirect(
        `${redirectBase}&msg=${encodeURIComponent(`Updated "${updated.title}" to ${modeLabel}`)}`
      );
    } catch (err) {
      if (req.headers.accept && req.headers.accept.includes('application/json')) {
        return res.status(400).json({ ok: false, error: err.message });
      }
      return res.redirect(`${redirectBase}&err=${encodeURIComponent(err.message)}`);
    }
  }
};
