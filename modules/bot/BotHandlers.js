import { Markup } from 'telegraf';
import { SettingService } from '../setting/SettingService.js';
import { HrisService, getLocalDateStr } from '../hris/HrisService.js';
import { ChatService } from '../chat/ChatService.js';
import { AiService } from '../ai/AiService.js';
import { MediaService, removeDirSafe } from '../media/MediaService.js';
import { MusicService } from '../music/MusicService.js';
import { invalidateMembershipCache } from './BotMiddleware.js';
import { registerMenuActions, handlePendingMenuInput, getMusicControlsKeyboard } from './BotMenu.js';
import { registerModerationHandlers, runModerationMessageChecks } from '../moderation/ModerationHandlers.js';

function getCommandArgs(text = '') {
  return String(text || '').replace(/^\/\S+\s*/, '').trim();
}

function getSenderName(from) {
  if (!from) return 'Unknown';
  return [from.first_name, from.last_name].filter(Boolean).join(' ').trim() || from.username || String(from.id);
}

async function handleGifCommand(ctx) {
  const replyMsg = ctx.message?.reply_to_message;
  const targetMsg = (ctx.message?.video || ctx.message?.video_note || ctx.message?.document)
    ? ctx.message
    : replyMsg;

  const media = targetMsg?.video || targetMsg?.video_note || (
    targetMsg?.document?.mime_type?.startsWith('video/') ? targetMsg.document : null
  );

  if (!media) {
    return ctx.reply('Reply to a video (or upload one with caption `/gif [start_sec] [duration<=10]`).', { parse_mode: 'Markdown' });
  }
  if (media.file_size && media.file_size > 20 * 1024 * 1024) {
    return ctx.reply('Video exceeds Telegram Bot API 20 MB download limit.');
  }

  const rawText = ctx.message?.text || ctx.message?.caption || '';
  const args = getCommandArgs(rawText).split(/\s+/).filter(Boolean);
  const startSec = Number(args[0] || 0);
  const durationSec = Math.min(10, Number(args[1] || 10));

  await ctx.reply(`Converting ${durationSec}s clip to GIF...`);
  let workDir = null;
  try {
    const fileLink = await ctx.telegram.getFileLink(media.file_id);
    const result = await MediaService.convertVideoUrlToGif({
      videoUrl: fileLink.href,
      startSec,
      durationSec,
      chatId: ctx.chat.id,
      requestedBy: ctx.from?.id || null
    });
    workDir = result.workDir;
    await ctx.replyWithAnimation({ source: result.outputPath }, { caption: `GIF (${result.duration}s from ${result.startSec}s)` });
  } catch (err) {
    await ctx.reply(`GIF conversion failed: ${err.message}`);
  } finally {
    if (workDir) await removeDirSafe(workDir);
  }
}

export function registerBotHandlers(bot) {
  registerMenuActions(bot);
  registerModerationHandlers(bot);

  // Auto-register group when bot is added
  bot.on('my_chat_member', async (ctx) => {
    const update = ctx.myChatMember;
    const status = update?.new_chat_member?.status;
    const chat = update?.chat;
    if (!chat || !['group', 'supergroup'].includes(chat.type)) return;

    if (['member', 'administrator'].includes(status)) {
      await SettingService.registerGroup({
        chatId: chat.id,
        title: chat.title || 'Group',
        chatType: chat.type,
        addedBy: update.from?.id || null,
        isActive: 1
      });
      invalidateMembershipCache(chat.id);
      await ctx.telegram.sendMessage(
        chat.id,
        `Hello! Group "${chat.title}" is now authorized. Use /menu to open the interactive control panel.`
      ).catch(() => {});
    } else if (['left', 'kicked'].includes(status)) {
      await SettingService.toggleGroupActive(chat.id, false);
      invalidateMembershipCache(chat.id);
    }
  });

  bot.command('start', async (ctx) => {
    await ctx.reply(
      'Welcome to Bot Telegram!\nAvailable modules: HRIS Attendance, Groq AI Assistant, Video-to-GIF, Chat Reply/Forward, and Video Chat Music.',
      Markup.inlineKeyboard([[Markup.button.callback('📋 Open Menu', 'menu:main')]])
    );
  });

  bot.command('help', async (ctx) => {
    const text = [
      '*Commands*',
      '• `/menu` — Open interactive inline hub',
      '• `/ai [on|off|status]` — Control AI switch',
      '• `/ask <question>` — Ask Groq AI directly',
      '• `/play <youtube_url>` (`/music`) — Play / queue music',
      '• `/pause`, `/resume`, `/skip`, `/queue`, `/stop`, `/nowplaying`',
      '• `/gif [start] [dur<=10]` — Convert video to GIF',
      '• `/register Full Name | Dept | Position` — Register employee',
      '• `/checkin` (`/absen`, `/masuk`), `/checkout` (`/pulang`)',
      '• `/leave <sick|permit|annual> <reason>` (`/izin`)',
      '• `/attendance`, `/recap [YYYY-MM-DD]`',
      '• `/reply <chat_id> <msg>`, `/forward <target_chat_id>`, `/id`',
      '• `/setgroup`, `/groups`, `/setstream <rtmp_url> <rtmp_key>`',
      '• *Moderation (Admins)*: `/ban`, `/mute`, `/unmute`, `/kick`, `/slowmode`, `/antispam`',
      '• *Moderation (Members)*: `/report` (reply to message)'
    ].join('\n');
    await ctx.reply(text, {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([[Markup.button.callback('📋 Open Menu', 'menu:main')]])
    });
  });

  bot.command('id', (ctx) => {
    return ctx.reply(`Chat ID: \`${ctx.chat.id}\`\nYour User ID: \`${ctx.from.id}\``, { parse_mode: 'Markdown' });
  });

  bot.command('setgroup', async (ctx) => {
    if (!['group', 'supergroup'].includes(ctx.chat.type)) {
      return ctx.reply('Run `/setgroup` inside the Telegram group you want to authorize.', { parse_mode: 'Markdown' });
    }
    await SettingService.registerGroup({
      chatId: ctx.chat.id,
      title: ctx.chat.title || 'Group',
      chatType: ctx.chat.type,
      addedBy: ctx.from.id,
      isActive: 1
    });
    invalidateMembershipCache(ctx.chat.id);
    return ctx.reply(`Authorized group "${ctx.chat.title}" (\`${ctx.chat.id}\`).`, { parse_mode: 'Markdown' });
  });

  bot.command('groups', async (ctx) => {
    const groups = await SettingService.getAllowedGroups(false);
    if (groups.length === 0) return ctx.reply('No groups registered yet.');
    const lines = groups.map((g) => `• ${g.title} (\`${g.chat_id}\`) — ${g.is_active ? 'Active' : 'Inactive'} | AI: ${g.ai_enabled ? 'ON' : 'OFF'}`);
    return ctx.reply(lines.join('\n'), { parse_mode: 'Markdown' });
  });

  bot.command('setstream', async (ctx) => {
    const args = getCommandArgs(ctx.message.text).split(/\s+/).filter(Boolean);
    if (args.length < 2) {
      return ctx.reply('Usage: `/setstream <rtmp_url> <rtmp_key>`', { parse_mode: 'Markdown' });
    }
    await SettingService.setGroupRtmp(ctx.chat.id, args[0], args[1]);
    return ctx.reply('RTMP stream settings saved for this group.');
  });

  // AI commands
  bot.command('ai', async (ctx) => {
    const arg = getCommandArgs(ctx.message.text).toLowerCase();
    const scopeChatId = ctx.chat.type !== 'private' ? ctx.chat.id : null;
    if (arg === 'on') {
      await SettingService.setAiEnabled(true, scopeChatId);
      return ctx.reply('AI is now ON.');
    }
    if (arg === 'off') {
      await SettingService.setAiEnabled(false, scopeChatId);
      return ctx.reply('AI is now OFF.');
    }
    const enabled = await SettingService.isAiEnabled(scopeChatId);
    return ctx.reply(`AI status: *${enabled ? 'ON' : 'OFF'}*`, { parse_mode: 'Markdown' });
  });

  bot.command('ask', async (ctx) => {
    const question = getCommandArgs(ctx.message.text);
    if (!question) return ctx.reply('Usage: `/ask <your question>`', { parse_mode: 'Markdown' });
    try {
      await ctx.sendChatAction('typing');
      const reply = await AiService.askGroq(question, ctx.chat.id);
      const sent = await ctx.reply(reply, { reply_to_message_id: ctx.message.message_id });
      await ChatService.logMessage({
        chatId: ctx.chat.id,
        chatTitle: ctx.chat.title || ctx.chat.username || String(ctx.chat.id),
        messageId: sent.message_id,
        senderName: 'AI Bot',
        direction: 'outgoing',
        isAiReply: 1,
        messageText: reply
      });
    } catch (err) {
      await ctx.reply(`AI error: ${err.message}`);
    }
  });

  // HRIS commands
  bot.command('register', async (ctx) => {
    const arg = getCommandArgs(ctx.message.text);
    if (!arg) return ctx.reply('Usage: `/register Full Name | Dept | Position`', { parse_mode: 'Markdown' });
    const emp = await HrisService.registerEmployeeTelegram(ctx.from, arg);
    return ctx.reply(`Registered: ${emp.full_name} | ${emp.department} | ${emp.position} (${emp.employee_code})`);
  });

  bot.command(['checkin', 'absen', 'masuk'], async (ctx) => {
    const res = await HrisService.checkInTelegram(ctx.from);
    return ctx.reply(res.message);
  });

  bot.command(['checkout', 'pulang'], async (ctx) => {
    const res = await HrisService.checkOutTelegram(ctx.from);
    return ctx.reply(res.message);
  });

  bot.command(['leave', 'izin'], async (ctx) => {
    const raw = getCommandArgs(ctx.message.text);
    const [type, ...reasonParts] = raw.split(/\s+/);
    try {
      const rec = await HrisService.submitLeaveTelegram(ctx.from, type, reasonParts.join(' '));
      return ctx.reply(`Leave recorded for ${rec.attendance_date}: ${rec.status.toUpperCase()} (${rec.notes || 'no notes'})`);
    } catch (err) {
      return ctx.reply(`Usage: \`/leave <sick|permit|annual> <reason>\`\n${err.message}`, { parse_mode: 'Markdown' });
    }
  });

  bot.command(['attendance', 'myattendance'], async (ctx) => {
    const rows = await HrisService.getMyAttendance(ctx.from);
    if (rows.length === 0) return ctx.reply('No attendance records found.');
    const lines = rows.map((r) => `• ${r.attendance_date} — ${r.status.toUpperCase()} | In: ${r.check_in_time?.slice(11, 16) || '-'} | Out: ${r.check_out_time?.slice(11, 16) || '-'} | ${r.work_hours}h`);
    return ctx.reply(lines.join('\n'));
  });

  bot.command('recap', async (ctx) => {
    const dateArg = getCommandArgs(ctx.message.text) || getLocalDateStr();
    const rows = await HrisService.getDailyRecap(dateArg);
    if (rows.length === 0) return ctx.reply(`No attendance records for ${dateArg}.`);
    const lines = [`Daily Recap (${dateArg}):`];
    for (const r of rows) {
      lines.push(`• ${r.full_name} — ${r.status.toUpperCase()} | In: ${r.check_in_time?.slice(11, 16) || '-'} | Out: ${r.check_out_time?.slice(11, 16) || '-'} | Break: ${r.break_minutes || 0}m`);
    }
    return ctx.reply(lines.join('\n'));
  });

  // Music commands
  bot.command(['play', 'music'], async (ctx) => {
    const url = getCommandArgs(ctx.message.text);
    if (!url) return ctx.reply('Usage: `/play <youtube_url>`', { parse_mode: 'Markdown' });
    try {
      await ctx.reply('Fetching track info...');
      const res = await MusicService.enqueueAndPlay(ctx.chat.id, url, ctx.from.id);
      if (res.queued) {
        return ctx.reply(`Queued #${res.position}: ${res.track.title} (${res.track.duration})`, getMusicControlsKeyboard());
      }
      return ctx.reply(`Now Playing (${res.mode}): ${res.track.title} (${res.track.duration})`, getMusicControlsKeyboard());
    } catch (err) {
      return ctx.reply(`Music error: ${err.message}`);
    }
  });

  bot.command('pause', async (ctx) => {
    try {
      await MusicService.pause(ctx.chat.id);
      return ctx.reply('Paused.');
    } catch (err) {
      return ctx.reply(err.message);
    }
  });

  bot.command('resume', async (ctx) => {
    try {
      await MusicService.resume(ctx.chat.id);
      return ctx.reply('Resumed.');
    } catch (err) {
      return ctx.reply(err.message);
    }
  });

  bot.command(['queue', 'q'], (ctx) => {
    const snap = MusicService.getQueueSnapshot(ctx.chat.id);
    if (!snap.current && snap.queue.length === 0) return ctx.reply('Queue is empty.');
    const lines = [];
    if (snap.current) lines.push(`▶️ Now Playing: ${snap.current.title}`);
    for (const item of snap.queue) lines.push(`${item.position}. ${item.title} (${item.duration})`);
    return ctx.reply(lines.join('\n'));
  });

  bot.command(['skip', 'next'], async (ctx) => {
    try {
      const res = await MusicService.skip(ctx.chat.id);
      return ctx.reply(res.ended ? 'Queue finished.' : `Skipped. Now playing: ${res.track.title}`);
    } catch (err) {
      return ctx.reply(err.message);
    }
  });

  bot.command(['stop', 'leavevc'], async (ctx) => {
    await MusicService.stop(ctx.chat.id);
    return ctx.reply('Playback stopped and queue cleared.');
  });

  bot.command(['nowplaying', 'np'], (ctx) => {
    const snap = MusicService.getQueueSnapshot(ctx.chat.id);
    if (!snap.current) return ctx.reply('Nothing is playing.');
    return ctx.reply(`▶️ ${snap.current.title} (${snap.current.duration}) [${snap.mode}${snap.paused ? ', paused' : ''}]`);
  });

  // Video -> GIF command
  bot.command('gif', handleGifCommand);

  // Reply & Forward commands
  bot.command('reply', async (ctx) => {
    const raw = getCommandArgs(ctx.message.text);
    if (!raw) return ctx.reply('Usage: `/reply <chat_id> <message>` (or reply to a message with `/reply <message>`)', { parse_mode: 'Markdown' });

    try {
      if (ctx.message.reply_to_message && !/^-?\d+\s+/.test(raw)) {
        await ChatService.sendReply({
          chatId: ctx.chat.id,
          text: raw,
          replyToMessageId: ctx.message.reply_to_message.message_id,
          senderName: getSenderName(ctx.from)
        });
        return;
      }
      const match = raw.match(/^(-?\d+)\s+([\s\S]+)$/);
      if (!match) return ctx.reply('Usage: `/reply <chat_id> <message>`', { parse_mode: 'Markdown' });
      await ChatService.sendReply({
        chatId: match[1],
        text: match[2],
        senderName: getSenderName(ctx.from)
      });
      return ctx.reply(`Sent to \`${match[1]}\`.`, { parse_mode: 'Markdown' });
    } catch (err) {
      return ctx.reply(`Reply failed: ${err.message}`);
    }
  });

  bot.command('forward', async (ctx) => {
    const targetChatId = getCommandArgs(ctx.message.text);
    const replyMsg = ctx.message.reply_to_message;
    if (!targetChatId || !replyMsg) {
      return ctx.reply('Reply to a message with `/forward <target_chat_id>`.', { parse_mode: 'Markdown' });
    }
    try {
      await ChatService.forwardMessage({
        fromChatId: ctx.chat.id,
        messageId: replyMsg.message_id,
        toChatId: targetChatId
      });
      return ctx.reply(`Forwarded to \`${targetChatId}\`.`, { parse_mode: 'Markdown' });
    } catch (err) {
      return ctx.reply(`Forward failed: ${err.message}`);
    }
  });

  // Caption /gif on uploaded videos
  bot.on(['video', 'video_note', 'document'], async (ctx, next) => {
    const blocked = await runModerationMessageChecks(ctx);
    if (blocked) return;
    const caption = ctx.message?.caption || '';
    if (caption.trim().toLowerCase().startsWith('/gif')) {
      return handleGifCommand(ctx);
    }
    return next();
  });

  // Text handler: moderation checks -> pending /menu input -> chat log -> AI auto-reply
  bot.on('text', async (ctx) => {
    const text = ctx.message?.text || '';
    if (text.startsWith('/')) return;

    const blocked = await runModerationMessageChecks(ctx);
    if (blocked) return;

    const consumed = await handlePendingMenuInput(ctx);
    if (consumed) return;

    const chatId = ctx.chat.id;
    const senderName = getSenderName(ctx.from);
    await ChatService.logMessage({
      chatId,
      chatTitle: ctx.chat.title || ctx.chat.username || senderName,
      messageId: ctx.message.message_id,
      senderId: ctx.from.id,
      senderName,
      senderUsername: ctx.from.username || null,
      direction: 'incoming',
      messageText: text
    }).catch(() => {});

    const isGroup = ['group', 'supergroup'].includes(ctx.chat.type);
    const aiEnabled = await SettingService.isAiEnabled(isGroup ? chatId : null);
    if (!aiEnabled) return;

    if (isGroup) {
      const autoReplyGroup = await SettingService.getBool('ai_auto_reply_group', true);
      if (!autoReplyGroup) return;
      const isReplyToBot = ctx.message.reply_to_message?.from?.id === ctx.botInfo?.id;
      const mentionOnly = await SettingService.isMentionOnly(chatId);
      const shouldReply = mentionOnly
        ? AiService.isMentionOrReply(text, ctx.botInfo?.username || '', isReplyToBot)
        : AiService.isQuestionMessage(text, ctx.botInfo?.username || '', isReplyToBot);
      if (!shouldReply) return;
    }

    try {
      await ctx.sendChatAction('typing');
      const answer = await AiService.askGroq(text, chatId);
      const sent = await ctx.reply(answer, { reply_to_message_id: ctx.message.message_id });
      await ChatService.logMessage({
        chatId,
        chatTitle: ctx.chat.title || ctx.chat.username || senderName,
        messageId: sent.message_id,
        senderName: 'AI Bot',
        direction: 'outgoing',
        isAiReply: 1,
        messageText: answer
      }).catch(() => {});
    } catch (err) {
      console.error('[AI] Auto-reply error:', err.message);
    }
  });
}
