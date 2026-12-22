import { Markup } from 'telegraf';
import {
  isAdminOnly,
  isGroupAdmin,
  isGroupChat,
  checkBotRights,
  checkTargetImmunity
} from './ModerationMiddleware.js';
import {
  ModerationService,
  parseDuration,
  formatDuration,
  getDisplayName,
  formatUserTag
} from './ModerationService.js';

function getArgs(text = '') {
  return String(text || '')
    .replace(/^\/\S+\s*/, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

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

/**
 * Alerts group admins via DM (for those who started the bot), optional log channel,
 * and posts a concise confirmation in the group.
 */
async function alertAdminsOfReport(ctx, { reportedMsg, targetUser, reporter, reason, reportId }) {
  const chatTitle = ctx.chat.title || String(ctx.chat.id);
  const snippet = (reportedMsg?.text || reportedMsg?.caption || '[non-text media]').slice(0, 300);
  const summary = [
    `🚩 *Spam Report #${reportId}*`,
    `• Group: ${chatTitle}`,
    `• Reported User: ${formatUserTag(targetUser)}`,
    `• Reporter: ${formatUserTag(reporter)}`,
    `• Reason: ${reason || 'Suspicious / spam message'}`,
    `• Message: ${snippet}`
  ].join('\n');

  const settings = await ModerationService.getSettings(ctx.chat.id);
  if (settings.log_chat_id) {
    await ctx.telegram.sendMessage(settings.log_chat_id, summary, { parse_mode: 'Markdown' }).catch(() => {});
    if (reportedMsg?.message_id) {
      await ctx.telegram.forwardMessage(settings.log_chat_id, ctx.chat.id, reportedMsg.message_id).catch(() => {});
    }
  }

  let notifiedCount = 0;
  try {
    const admins = await ctx.telegram.getChatAdministrators(ctx.chat.id);
    for (const admin of admins) {
      if (admin.user?.is_bot) continue;
      try {
        await ctx.telegram.sendMessage(admin.user.id, summary, { parse_mode: 'Markdown' });
        notifiedCount += 1;
      } catch {
        // Admin has not started a private chat with the bot yet
      }
    }
  } catch {
    // Ignore if admin list cannot be fetched
  }

  return notifiedCount;
}

/**
 * Runs Slow Mode & Aggressive Anti-Spam checks on incoming group messages.
 * Returns true if the message was deleted/handled and should NOT proceed to AI/chat handlers.
 */
export async function runModerationMessageChecks(ctx) {
  if (!isGroupChat(ctx) || !ctx.from || !ctx.message) return false;
  if (ctx.from.is_bot) return false;

  const settings = await ModerationService.getSettings(ctx.chat.id);
  if (!settings.slowmode_seconds && !settings.antispam_enabled) return false;

  // Admin immunity: admins and owners are exempt from slow mode & anti-spam
  if (await isGroupAdmin(ctx, ctx.from.id)) return false;

  const text = ctx.message.text || ctx.message.caption || '';

  // 1. Slow Mode enforcement
  if (settings.slowmode_seconds > 0) {
    const slow = ModerationService.checkSlowMode(ctx.chat.id, ctx.from.id, settings.slowmode_seconds);
    if (slow.blocked) {
      await ctx.deleteMessage(ctx.message.message_id).catch(() => {});
      const warn = await ctx.reply(
        `⏳ ${formatUserTag(ctx.from)}, slow mode is active. Please wait **${slow.waitSeconds}s** before sending another message.`,
        { parse_mode: 'Markdown' }
      ).catch(() => null);
      if (warn) {
        setTimeout(() => ctx.telegram.deleteMessage(ctx.chat.id, warn.message_id).catch(() => {}), 5_000);
      }
      return true;
    }
  }

  // 2. Aggressive Anti-Spam enforcement
  if (settings.antispam_enabled) {
    const spam = ModerationService.checkAntiSpam(ctx.chat.id, ctx.from.id, text, settings);
    if (spam.flagged) {
      await ctx.deleteMessage(ctx.message.message_id).catch(() => {});

      let actionText = 'Message deleted (warning)';
      if (spam.shouldMute) {
        const rights = await checkBotRights(ctx, ['can_restrict_members']);
        if (rights.ok) {
          const untilDate = Math.floor(Date.now() / 1000) + ModerationService.AUTO_MUTE_SECONDS;
          await ctx.telegram.restrictChatMember(ctx.chat.id, ctx.from.id, {
            permissions: RESTRICTED_PERMISSIONS,
            until_date: untilDate
          }).catch(() => {});
          actionText = `Message deleted & muted for ${formatDuration(ModerationService.AUTO_MUTE_SECONDS)}`;
        }
      }

      await ModerationService.logAction({
        chatId: ctx.chat.id,
        action: 'antispam',
        targetId: ctx.from.id,
        targetName: getDisplayName(ctx.from),
        targetUsername: ctx.from.username || null,
        durationSeconds: spam.shouldMute ? ModerationService.AUTO_MUTE_SECONDS : null,
        reason: spam.reason,
        messageId: ctx.message.message_id
      });

      const warn = await ctx.reply(
        `🛡️ *Anti-Spam*: ${formatUserTag(ctx.from)} — ${spam.reason}.\n_${actionText}._`,
        { parse_mode: 'Markdown' }
      ).catch(() => null);
      if (warn) {
        setTimeout(() => ctx.telegram.deleteMessage(ctx.chat.id, warn.message_id).catch(() => {}), 10_000);
      }
      return true;
    }
  }

  return false;
}

export function registerModerationHandlers(bot) {
  // 1. /ban [@username|id] [reason] (supports -d to revoke/delete recent messages, or reply)
  bot.command('ban', isAdminOnly(), async (ctx) => {
    const rights = await checkBotRights(ctx, ['can_restrict_members']);
    if (!rights.ok) return ctx.reply(rights.message, { parse_mode: 'Markdown' });

    const args = getArgs(ctx.message.text);
    const deleteRecent = args.includes('-d') || args.includes('--delete');
    const cleanArgs = args.filter((a) => a !== '-d' && a !== '--delete');

    const { target, remainingArgs, error } = await ModerationService.resolveTarget(ctx, cleanArgs);
    if (!target) {
      return ctx.reply(`Usage: \`/ban @username [reason]\` (or reply with \`/ban [reason]\`; add \`-d\` to delete recent messages)\n${error}`, { parse_mode: 'Markdown' });
    }

    const immunity = await checkTargetImmunity(ctx, target.id);
    if (immunity.immune) return ctx.reply(`🛡️ ${immunity.reason}`);

    const reason = remainingArgs.join(' ').trim() || 'No reason provided';
    try {
      await ctx.telegram.banChatMember(ctx.chat.id, target.id, {
        revoke_messages: deleteRecent
      });
      await ModerationService.logAction({
        chatId: ctx.chat.id,
        action: 'ban',
        actorId: ctx.from.id,
        actorName: getDisplayName(ctx.from),
        targetId: target.id,
        targetName: target.name,
        targetUsername: target.username,
        reason,
        messageId: ctx.message.reply_to_message?.message_id || null
      });
      return ctx.reply(
        `🔨 **Banned** ${formatUserTag(target)}${deleteRecent ? ' (recent messages deleted)' : ''}\nReason: ${reason}`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      return ctx.reply(`❌ Failed to ban user: ${err.message}`);
    }
  });

  // 2. /mute [@username|id] [duration] [reason] (or reply)
  bot.command('mute', isAdminOnly(), async (ctx) => {
    const rights = await checkBotRights(ctx, ['can_restrict_members']);
    if (!rights.ok) return ctx.reply(rights.message, { parse_mode: 'Markdown' });

    const args = getArgs(ctx.message.text);
    const { target, remainingArgs, error } = await ModerationService.resolveTarget(ctx, args);
    if (!target) {
      return ctx.reply(`Usage: \`/mute @username [10m|1h|1d|perm] [reason]\` (or reply)\n${error}`, { parse_mode: 'Markdown' });
    }

    const immunity = await checkTargetImmunity(ctx, target.id);
    if (immunity.immune) return ctx.reply(`🛡️ ${immunity.reason}`);

    let durationSeconds = null;
    let reasonParts = remainingArgs;
    if (remainingArgs.length > 0) {
      const parsed = parseDuration(remainingArgs[0]);
      if (parsed !== undefined) {
        durationSeconds = parsed;
        reasonParts = remainingArgs.slice(1);
      }
    }

    const reason = reasonParts.join(' ').trim() || 'No reason provided';
    const untilDate = durationSeconds ? Math.floor(Date.now() / 1000) + durationSeconds : 0;

    try {
      await ctx.telegram.restrictChatMember(ctx.chat.id, target.id, {
        permissions: RESTRICTED_PERMISSIONS,
        until_date: untilDate
      });
      await ModerationService.logAction({
        chatId: ctx.chat.id,
        action: 'mute',
        actorId: ctx.from.id,
        actorName: getDisplayName(ctx.from),
        targetId: target.id,
        targetName: target.name,
        targetUsername: target.username,
        durationSeconds,
        reason,
        messageId: ctx.message.reply_to_message?.message_id || null
      });
      return ctx.reply(
        `🔇 **Muted** ${formatUserTag(target)} for **${formatDuration(durationSeconds)}**\nReason: ${reason}`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      return ctx.reply(`❌ Failed to mute user: ${err.message}`);
    }
  });

  // 2b. /unmute [@username|id] (or reply)
  bot.command('unmute', isAdminOnly(), async (ctx) => {
    const rights = await checkBotRights(ctx, ['can_restrict_members']);
    if (!rights.ok) return ctx.reply(rights.message, { parse_mode: 'Markdown' });

    const args = getArgs(ctx.message.text);
    const { target, error } = await ModerationService.resolveTarget(ctx, args);
    if (!target) {
      return ctx.reply(`Usage: \`/unmute @username\` (or reply)\n${error}`, { parse_mode: 'Markdown' });
    }

    try {
      await ctx.telegram.restrictChatMember(ctx.chat.id, target.id, {
        permissions: FULL_MEMBER_PERMISSIONS
      });
      await ModerationService.logAction({
        chatId: ctx.chat.id,
        action: 'unmute',
        actorId: ctx.from.id,
        actorName: getDisplayName(ctx.from),
        targetId: target.id,
        targetName: target.name,
        targetUsername: target.username
      });
      return ctx.reply(`🔊 **Unmuted** ${formatUserTag(target)}.`, { parse_mode: 'Markdown' });
    } catch (err) {
      return ctx.reply(`❌ Failed to unmute user: ${err.message}`);
    }
  });

  // 3. /kick [@username|id] [reason] (ban + immediate unban so user can rejoin)
  bot.command('kick', isAdminOnly(), async (ctx) => {
    const rights = await checkBotRights(ctx, ['can_restrict_members']);
    if (!rights.ok) return ctx.reply(rights.message, { parse_mode: 'Markdown' });

    const args = getArgs(ctx.message.text);
    const { target, remainingArgs, error } = await ModerationService.resolveTarget(ctx, args);
    if (!target) {
      return ctx.reply(`Usage: \`/kick @username [reason]\` (or reply)\n${error}`, { parse_mode: 'Markdown' });
    }

    const immunity = await checkTargetImmunity(ctx, target.id);
    if (immunity.immune) return ctx.reply(`🛡️ ${immunity.reason}`);

    const reason = remainingArgs.join(' ').trim() || 'No reason provided';
    try {
      await ctx.telegram.banChatMember(ctx.chat.id, target.id);
      await ctx.telegram.unbanChatMember(ctx.chat.id, target.id, { only_if_banned: true });
      await ModerationService.logAction({
        chatId: ctx.chat.id,
        action: 'kick',
        actorId: ctx.from.id,
        actorName: getDisplayName(ctx.from),
        targetId: target.id,
        targetName: target.name,
        targetUsername: target.username,
        reason,
        messageId: ctx.message.reply_to_message?.message_id || null
      });
      return ctx.reply(
        `👢 **Kicked** ${formatUserTag(target)} (can rejoin via invite link)\nReason: ${reason}`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      return ctx.reply(`❌ Failed to kick user: ${err.message}`);
    }
  });

  // 4. /slowmode [seconds|off] (Admin Only; admins are always exempt)
  bot.command('slowmode', isAdminOnly(), async (ctx) => {
    const arg = (getArgs(ctx.message.text)[0] || '').toLowerCase();
    if (!arg) {
      const settings = await ModerationService.getSettings(ctx.chat.id);
      return ctx.reply(
        settings.slowmode_seconds > 0
          ? `⏳ Slow mode is currently **${settings.slowmode_seconds}s** (admins exempt).`
          : '⏳ Slow mode is currently **OFF**.',
        { parse_mode: 'Markdown' }
      );
    }

    let seconds = 0;
    if (arg !== 'off' && arg !== '0') {
      const parsed = /^\d+$/.test(arg) ? Number(arg) : parseDuration(arg);
      if (!parsed || parsed < 0 || parsed > 3600) {
        return ctx.reply('Usage: `/slowmode [seconds|10s|30s|1m|off]` (0–3600s)', { parse_mode: 'Markdown' });
      }
      seconds = parsed;
    }

    await ModerationService.setSlowMode(ctx.chat.id, seconds, ctx.from.id);
    await ModerationService.logAction({
      chatId: ctx.chat.id,
      action: 'slowmode',
      actorId: ctx.from.id,
      actorName: getDisplayName(ctx.from),
      durationSeconds: seconds,
      reason: seconds > 0 ? `Enabled (${seconds}s)` : 'Disabled'
    });

    const rights = await checkBotRights(ctx, ['can_delete_messages']);
    const note = !rights.ok && seconds > 0
      ? `\n${rights.message} (needed to auto-delete messages sent during cooldown)`
      : '';

    return ctx.reply(
      seconds > 0
        ? `⏳ Slow mode set to **${formatDuration(seconds)}** for regular members (admins exempt).${note}`
        : '⏳ Slow mode turned **OFF**.',
      { parse_mode: 'Markdown' }
    );
  });

  // 5. /report [reason] (Regular Members allowed — alerts group admins!)
  bot.command('report', async (ctx) => {
    if (!isGroupChat(ctx)) {
      return ctx.reply('Use `/report` by replying to a message inside a Telegram group.', { parse_mode: 'Markdown' });
    }
    const reportedMsg = ctx.message.reply_to_message;
    if (!reportedMsg) {
      return ctx.reply('Reply to the suspicious/spam message with `/report [reason]`.', { parse_mode: 'Markdown' });
    }

    const reason = getArgs(ctx.message.text).join(' ').trim() || 'Suspicious / spam message';
    const targetUser = reportedMsg.from || null;

    const reportId = await ModerationService.createSpamReport({
      chatId: ctx.chat.id,
      messageId: reportedMsg.message_id,
      reportedUserId: targetUser?.id || null,
      reportedUsername: targetUser?.username || null,
      reportedName: targetUser ? getDisplayName(targetUser) : 'Unknown',
      reporterId: ctx.from.id,
      reporterUsername: ctx.from.username || null,
      reporterName: getDisplayName(ctx.from),
      reason
    });

    await ModerationService.logAction({
      chatId: ctx.chat.id,
      action: 'report',
      actorId: ctx.from.id,
      actorName: getDisplayName(ctx.from),
      targetId: targetUser?.id || null,
      targetName: targetUser ? getDisplayName(targetUser) : null,
      targetUsername: targetUser?.username || null,
      reason,
      messageId: reportedMsg.message_id
    });

    const notified = await alertAdminsOfReport(ctx, {
      reportedMsg,
      targetUser,
      reporter: ctx.from,
      reason,
      reportId
    });

    return ctx.reply(
      `🚩 Report **#${reportId}** logged and sent to admins${notified > 0 ? ` (${notified} notified via DM)` : ''}. Thank you for keeping the group safe.`,
      {
        parse_mode: 'Markdown',
        reply_to_message_id: reportedMsg.message_id,
        ...Markup.inlineKeyboard([
          [Markup.button.callback('✅ Dismiss', `mod:dismiss:${reportId}`)]
        ])
      }
    );
  });

  // Inline button callback: admin can dismiss a report notice
  bot.action(/^mod:dismiss:(\d+)$/, isAdminOnly(), async (ctx) => {
    await ctx.answerCbQuery('Report dismissed.');
    await ctx.deleteMessage().catch(() => {});
  });

  // 6. /antispam [on|off|links on|links off|status] (Admin Toggle Only)
  bot.command('antispam', isAdminOnly(), async (ctx) => {
    const args = getArgs(ctx.message.text).map((a) => a.toLowerCase());
    const action = args[0];

    if (action === 'on') {
      await ModerationService.setAntiSpam(ctx.chat.id, true, ctx.from.id);
      await ModerationService.logAction({
        chatId: ctx.chat.id,
        action: 'antispam',
        actorId: ctx.from.id,
        actorName: getDisplayName(ctx.from),
        reason: 'Enabled'
      });
      const rights = await checkBotRights(ctx, ['can_delete_messages', 'can_restrict_members']);
      const note = !rights.ok ? `\n${rights.message}` : '';
      return ctx.reply(`🛡️ Aggressive Anti-Spam is now **ON** (admins exempt).${note}`, { parse_mode: 'Markdown' });
    }

    if (action === 'off') {
      await ModerationService.setAntiSpam(ctx.chat.id, false, ctx.from.id);
      await ModerationService.logAction({
        chatId: ctx.chat.id,
        action: 'antispam',
        actorId: ctx.from.id,
        actorName: getDisplayName(ctx.from),
        reason: 'Disabled'
      });
      return ctx.reply('🛡️ Aggressive Anti-Spam is now **OFF**.', { parse_mode: 'Markdown' });
    }

    if (action === 'links' && (args[1] === 'on' || args[1] === 'off')) {
      const allow = args[1] === 'on';
      await ModerationService.setAllowLinks(ctx.chat.id, allow, ctx.from.id);
      return ctx.reply(`🔗 Links inside group are now **${allow ? 'ALLOWED' : 'BLOCKED'}** when Anti-Spam is ON.`, { parse_mode: 'Markdown' });
    }

    const settings = await ModerationService.getSettings(ctx.chat.id);
    return ctx.reply(
      [
        '🛡️ *Anti-Spam Status*',
        `• Enabled: *${settings.antispam_enabled ? 'ON' : 'OFF'}*`,
        `• Links Allowed: *${settings.allow_links ? 'YES' : 'NO'}*`,
        `• Slow Mode: *${settings.slowmode_seconds > 0 ? `${settings.slowmode_seconds}s` : 'OFF'}*`,
        'Usage: `/antispam on|off`, `/antispam links on|off`'
      ].join('\n'),
      { parse_mode: 'Markdown' }
    );
  });
}
