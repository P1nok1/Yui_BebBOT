import { BotService } from '../bot/BotService.js';
import { SettingService } from '../setting/SettingService.js';
import { ModerationRepository } from './ModerationRepository.js';
import {
  ModerationService,
  parseDuration,
  formatDuration
} from './ModerationService.js';

const ADMIN_STATUSES = new Set(['creator', 'administrator']);

const RESTRICTED_PERMISSIONS = {
  can_send_messages: false,
  can_send_audios: false,
  can_send_documents: false,
  can_send_photos: false,
  can_send_videos: false,
  can_send_video_notes: false,
  can_send_voice_notes: false,
  can_send_polls: false,
  can_send_other_messages: false,
  can_add_web_page_previews: false
};

const FULL_MEMBER_PERMISSIONS = {
  can_send_messages: true,
  can_send_audios: true,
  can_send_documents: true,
  can_send_photos: true,
  can_send_videos: true,
  can_send_video_notes: true,
  can_send_voice_notes: true,
  can_send_polls: true,
  can_send_other_messages: true,
  can_add_web_page_previews: true
};

async function resolveTargetFromWeb(chatId, rawTarget) {
  const clean = String(rawTarget || '').trim();
  if (!clean) {
    throw new Error('User ID or @username is required.');
  }

  if (/^\d{5,15}$/.test(clean)) {
    return {
      id: Number(clean),
      username: null,
      name: clean
    };
  }

  const found = await ModerationRepository.findUserByUsername(chatId, clean);
  if (found) {
    return {
      id: Number(found.id),
      username: found.username || clean.replace(/^@/, ''),
      name: found.name || clean
    };
  }

  throw new Error(`Could not resolve "${clean}" from this group's chat logs. Enter a numeric Telegram User ID instead.`);
}

async function assertBotCanModerateAndTargetNotImmune(bot, chatId, targetId) {
  const me = await bot.telegram.getMe();
  if (String(targetId) === String(me.id)) {
    throw new Error('Cannot moderate the bot itself.');
  }

  const botMember = await bot.telegram.getChatMember(chatId, me.id);
  if (botMember.status !== 'administrator' && botMember.status !== 'creator') {
    throw new Error('The bot must be promoted to Group Admin first.');
  }
  if (botMember.status !== 'creator' && !botMember.can_restrict_members) {
    throw new Error('Bot is missing the "can_restrict_members" (Ban users) admin permission.');
  }

  try {
    const targetMember = await bot.telegram.getChatMember(chatId, targetId);
    if (ADMIN_STATUSES.has(targetMember.status)) {
      throw new Error('Group admins and owners are immune to moderation actions.');
    }
  } catch (err) {
    if (err.message.includes('immune')) throw err;
  }
}

export const ModerationController = {
  async index(req, res) {
    try {
      const groups = await SettingService.getAllowedGroups(false);
      const selectedChatId = String(req.query.chat_id || groups[0]?.chat_id || '');
      const [members, logs, settings] = await Promise.all([
        selectedChatId ? ModerationRepository.getRecentChatMembers(selectedChatId, 50) : [],
        ModerationRepository.getRecentLogs(selectedChatId || null, 40),
        selectedChatId ? ModerationService.getSettings(selectedChatId) : null
      ]);

      return res.render('moderation/index', {
        title: 'Moderation — Bot Telegram Admin',
        activePage: 'moderation',
        groups,
        selectedChatId,
        members,
        logs,
        settings,
        message: req.query.msg || null,
        error: req.query.err || null
      });
    } catch (err) {
      return res.status(500).render('moderation/index', {
        title: 'Moderation — Bot Telegram Admin',
        activePage: 'moderation',
        groups: [],
        selectedChatId: '',
        members: [],
        logs: [],
        settings: null,
        error: err.message
      });
    }
  },

  async executeAction(req, res) {
    const chatId = String(req.body.chat_id || '').trim();
    const redirectBase = chatId
      ? `/moderation?chat_id=${encodeURIComponent(chatId)}`
      : '/moderation';

    try {
      if (!chatId) throw new Error('Please select a group.');

      const bot = BotService.getBot();
      if (!bot) throw new Error('Telegram bot is not running.');

      const action = String(req.body.action || '').trim().toLowerCase();
      if (!['ban', 'kick', 'mute', 'unmute'].includes(action)) {
        throw new Error('Invalid moderation action.');
      }

      const target = await resolveTargetFromWeb(chatId, req.body.target);
      await assertBotCanModerateAndTargetNotImmune(bot, chatId, target.id);

      const reason = String(req.body.reason || '').trim() || 'Moderated via Web Admin Panel';
      const deleteRecent = Boolean(req.body.delete_recent);
      const actorName = req.session?.user?.full_name || req.session?.user?.username || 'Web Admin';
      const actorId = req.session?.user?.telegram_user_id || null;

      let durationSeconds = null;
      let summary = '';

      if (action === 'ban') {
        await bot.telegram.banChatMember(chatId, target.id, {
          revoke_messages: deleteRecent
        });
        summary = `Banned ${target.username ? `@${target.username}` : target.name}${deleteRecent ? ' (recent messages deleted)' : ''}.`;
      } else if (action === 'kick') {
        await bot.telegram.banChatMember(chatId, target.id);
        await bot.telegram.unbanChatMember(chatId, target.id, { only_if_banned: true });
        summary = `Kicked ${target.username ? `@${target.username}` : target.name} (can rejoin via invite link).`;
      } else if (action === 'mute') {
        const rawDur = String(req.body.duration || '').trim();
        if (rawDur) {
          const parsed = parseDuration(rawDur);
          if (parsed === undefined) {
            throw new Error('Invalid mute duration. Use e.g. 10m, 1h, 1d, or perm.');
          }
          durationSeconds = parsed;
        }
        const untilDate = durationSeconds ? Math.floor(Date.now() / 1000) + durationSeconds : 0;
        await bot.telegram.restrictChatMember(chatId, target.id, {
          permissions: RESTRICTED_PERMISSIONS,
          until_date: untilDate
        });
        summary = `Muted ${target.username ? `@${target.username}` : target.name} (${formatDuration(durationSeconds)}).`;
      } else if (action === 'unmute') {
        await bot.telegram.restrictChatMember(chatId, target.id, {
          permissions: FULL_MEMBER_PERMISSIONS
        });
        summary = `Unmuted ${target.username ? `@${target.username}` : target.name}.`;
      }

      await ModerationService.logAction({
        chatId,
        action,
        actorId,
        actorName,
        targetId: target.id,
        targetName: target.name,
        targetUsername: target.username,
        durationSeconds,
        reason
      });

      return res.redirect(`${redirectBase}&msg=${encodeURIComponent(summary)}`);
    } catch (err) {
      return res.redirect(`${redirectBase}&err=${encodeURIComponent(err.message)}`);
    }
  }
};
