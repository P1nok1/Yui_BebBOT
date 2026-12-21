import { Markup } from 'telegraf';
import { HrisService, getLocalDateStr } from '../hris/HrisService.js';
import { SettingService } from '../setting/SettingService.js';
import { MusicService } from '../music/MusicService.js';

const PENDING_TTL_MS = 3 * 60 * 1000;
const pendingInputs = new Map();

function pendingKey(chatId, userId) {
  return `${chatId}:${userId}`;
}

export function setPendingInput(chatId, userId, type, extra = {}) {
  pendingInputs.set(pendingKey(chatId, userId), {
    type,
    targetChatId: chatId,
    expiresAt: Date.now() + PENDING_TTL_MS,
    ...extra
  });
}

export function getMainMenuKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🏢 Employee Attendance', 'menu:attendance')],
    [Markup.button.callback('⚙️ Setting Attendance', 'menu:setting')],
    [Markup.button.callback('🎵 Play Music (Video Chat)', 'menu:music')],
    [Markup.button.callback('🧠 AI Bot Switch', 'menu:ai')]
  ]);
}

export function getMusicControlsKeyboard() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('▶️ Play YouTube', 'music:prompt'),
      Markup.button.callback('⏸ Pause', 'music:pause'),
      Markup.button.callback('▶️ Resume', 'music:resume')
    ],
    [
      Markup.button.callback('⏭ Skip', 'music:skip'),
      Markup.button.callback('📜 Queue', 'music:queue'),
      Markup.button.callback('⏹ Stop', 'music:stop')
    ],
    [Markup.button.callback('⬅️ Back to Menu', 'menu:main')]
  ]);
}

async function renderAttendanceMenu(ctx, edit = true) {
  const { employee, attendance, date } = await HrisService.getTodayStatus(ctx.from);
  const lines = [
    `🏢 *Employee Attendance* (${date})`,
    employee ? `Name: *${employee.full_name}* (${employee.department || 'General'})` : 'Profile will be auto-created on check-in.',
    ''
  ];
  if (attendance) {
    lines.push(`Status: *${String(attendance.status).toUpperCase()}*`);
    lines.push(`Check In: \`${attendance.check_in_time || '-'}\``);
    lines.push(`Break Start: \`${attendance.break_start_time || '-'}\``);
    lines.push(`Break End: \`${attendance.break_end_time || '-'}\` (${attendance.break_minutes || 0} min)`);
    lines.push(`Check Out: \`${attendance.check_out_time || '-'}\` (${attendance.work_hours || 0} h)`);
  } else {
    lines.push('No attendance recorded for today yet.');
  }

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback('✅ Hadir', 'hris:checkin'),
      Markup.button.callback('☕ Istirahat Start', 'hris:break_start')
    ],
    [
      Markup.button.callback('🔄 Istirahat End', 'hris:break_end'),
      Markup.button.callback('🏠 Pulang', 'hris:checkout')
    ],
    [Markup.button.callback('⬅️ Back to Menu', 'menu:main')]
  ]);

  const text = lines.join('\n');
  if (edit && ctx.callbackQuery) {
    await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
  } else {
    await ctx.reply(text, { parse_mode: 'Markdown', ...keyboard });
  }
}

async function renderSettingMenu(ctx, edit = true) {
  const schedule = await SettingService.getWorkSchedule();
  const text = [
    '⚙️ *Setting Attendance*',
    `Work Hours: \`${schedule.workStartTime} - ${schedule.workEndTime}\``,
    `Break Hours: \`${schedule.breakStartTime} - ${schedule.breakEndTime}\` (max ${schedule.breakDurationMinutes} min)`
  ].join('\n');

  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('📋 Attendance List (Today)', 'setting:recap')],
    [Markup.button.callback('👤 Setting Employee', 'setting:employee')],
    [
      Markup.button.callback('🕒 Work Hours', 'setting:work_hours'),
      Markup.button.callback('☕ Break Hours', 'setting:break_hours')
    ],
    [Markup.button.callback('⬅️ Back to Menu', 'menu:main')]
  ]);

  if (edit && ctx.callbackQuery) {
    await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
  } else {
    await ctx.reply(text, { parse_mode: 'Markdown', ...keyboard });
  }
}

async function renderAiMenu(ctx, edit = true) {
  const chatId = ctx.chat?.id;
  const enabled = await SettingService.isAiEnabled(chatId);
  const text = `🧠 *AI Bot Switch*\nCurrent Status: *${enabled ? '🟢 ON' : '🔴 OFF'}*`;
  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback('🟢 AI ON', 'ai:on'),
      Markup.button.callback('🔴 AI OFF', 'ai:off')
    ],
    [Markup.button.callback('⬅️ Back to Menu', 'menu:main')]
  ]);
  if (edit && ctx.callbackQuery) {
    await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
  } else {
    await ctx.reply(text, { parse_mode: 'Markdown', ...keyboard });
  }
}

async function renderMusicMenu(ctx, edit = true) {
  const snap = MusicService.getQueueSnapshot(ctx.chat.id);
  const lines = ['🎵 *Play Music (Video Chat)*'];
  if (snap.current) {
    lines.push(`Now Playing: *${snap.current.title}* (${snap.paused ? 'Paused' : 'Playing'}, mode: ${snap.mode})`);
    lines.push(`Queued: ${snap.queue.length}`);
  } else {
    lines.push('Nothing playing right now.');
  }
  const text = lines.join('\n');
  const keyboard = getMusicControlsKeyboard();
  if (edit && ctx.callbackQuery) {
    await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
  } else {
    await ctx.reply(text, { parse_mode: 'Markdown', ...keyboard });
  }
}

export async function showMainMenu(ctx, edit = false) {
  const text = '📋 *Main Menu*\nChoose a feature below:';
  const keyboard = getMainMenuKeyboard();
  if (edit && ctx.callbackQuery) {
    await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
  } else {
    await ctx.reply(text, { parse_mode: 'Markdown', ...keyboard });
  }
}

export async function handlePendingMenuInput(ctx) {
  const chatId = ctx.chat?.id;
  const userId = ctx.from?.id;
  if (!chatId || !userId) return false;

  const key = pendingKey(chatId, userId);
  const entry = pendingInputs.get(key);
  if (!entry) return false;

  pendingInputs.delete(key);
  if (entry.expiresAt < Date.now()) {
    await ctx.reply('That prompt expired. Please open /menu and try again.');
    return true;
  }

  const input = String(ctx.message?.text || '').trim();
  if (!input || input.toLowerCase() === 'cancel') {
    await ctx.reply('Cancelled.');
    return true;
  }

  try {
    if (entry.type === 'play_music') {
      await ctx.reply('Fetching track info...');
      const res = await MusicService.enqueueAndPlay(entry.targetChatId, input, userId);
      if (res.queued) {
        await ctx.reply(`Queued #${res.position}: ${res.track.title} (${res.track.duration})`, getMusicControlsKeyboard());
      } else {
        await ctx.reply(`Now Playing (${res.mode}): ${res.track.title} (${res.track.duration})`, getMusicControlsKeyboard());
      }
      return true;
    }

    if (entry.type === 'set_employee') {
      const emp = await HrisService.registerEmployeeTelegram(ctx.from, input);
      await ctx.reply(`Employee saved: ${emp.full_name} | ${emp.department} | ${emp.position} (${emp.employee_code})`);
      return true;
    }

    if (entry.type === 'set_work_hours') {
      const parts = input.split(/\s+/);
      if (parts.length < 2 || !SettingService.isValidTime(parts[0]) || !SettingService.isValidTime(parts[1])) {
        await ctx.reply('Invalid format. Send: `09:00 17:00`', { parse_mode: 'Markdown' });
        return true;
      }
      await SettingService.set('work_start_time', parts[0]);
      await SettingService.set('work_end_time', parts[1]);
      await ctx.reply(`Work hours updated to ${parts[0]} - ${parts[1]}`);
      return true;
    }

    if (entry.type === 'set_break_hours') {
      const parts = input.split(/\s+/);
      if (parts.length < 2 || !SettingService.isValidTime(parts[0]) || !SettingService.isValidTime(parts[1])) {
        await ctx.reply('Invalid format. Send: `12:00 13:00 60`', { parse_mode: 'Markdown' });
        return true;
      }
      await SettingService.set('break_start_time', parts[0]);
      await SettingService.set('break_end_time', parts[1]);
      if (parts[2] && !Number.isNaN(Number(parts[2]))) {
        await SettingService.set('break_duration_minutes', String(Number(parts[2])));
      }
      await ctx.reply(`Break hours updated to ${parts[0]} - ${parts[1]}${parts[2] ? ` (${parts[2]} min)` : ''}`);
      return true;
    }
  } catch (err) {
    await ctx.reply(`Error: ${err.message}`);
    return true;
  }

  return false;
}

export function registerMenuActions(bot) {
  bot.command('menu', (ctx) => showMainMenu(ctx, false));

  bot.action('menu:main', async (ctx) => {
    await ctx.answerCbQuery();
    await showMainMenu(ctx, true);
  });

  bot.action('menu:attendance', async (ctx) => {
    await ctx.answerCbQuery();
    await renderAttendanceMenu(ctx, true);
  });

  bot.action('menu:setting', async (ctx) => {
    await ctx.answerCbQuery();
    await renderSettingMenu(ctx, true);
  });

  bot.action('menu:music', async (ctx) => {
    await ctx.answerCbQuery();
    await renderMusicMenu(ctx, true);
  });

  bot.action('menu:ai', async (ctx) => {
    await ctx.answerCbQuery();
    await renderAiMenu(ctx, true);
  });

  // Attendance actions
  bot.action('hris:checkin', async (ctx) => {
    const res = await HrisService.checkInTelegram(ctx.from);
    await ctx.answerCbQuery(res.ok ? 'Checked in!' : 'Notice');
    await ctx.reply(res.message);
    await renderAttendanceMenu(ctx, true).catch(() => {});
  });

  bot.action('hris:break_start', async (ctx) => {
    const res = await HrisService.breakStartTelegram(ctx.from);
    await ctx.answerCbQuery(res.ok ? 'Break started!' : 'Notice');
    await ctx.reply(res.message);
    await renderAttendanceMenu(ctx, true).catch(() => {});
  });

  bot.action('hris:break_end', async (ctx) => {
    const res = await HrisService.breakEndTelegram(ctx.from);
    await ctx.answerCbQuery(res.ok ? 'Break ended!' : 'Notice');
    await ctx.reply(res.message);
    await renderAttendanceMenu(ctx, true).catch(() => {});
  });

  bot.action('hris:checkout', async (ctx) => {
    const res = await HrisService.checkOutTelegram(ctx.from);
    await ctx.answerCbQuery(res.ok ? 'Checked out!' : 'Notice');
    await ctx.reply(res.message);
    await renderAttendanceMenu(ctx, true).catch(() => {});
  });

  // Setting actions
  bot.action('setting:recap', async (ctx) => {
    await ctx.answerCbQuery();
    const today = getLocalDateStr();
    const rows = await HrisService.getDailyRecap(today);
    if (rows.length === 0) {
      await ctx.reply(`No attendance records for today (${today}).`);
      return;
    }
    const lines = [`📋 *Attendance List (${today})*`];
    for (const r of rows) {
      lines.push(`• ${r.full_name} — ${String(r.status).toUpperCase()} | In: ${r.check_in_time?.slice(11, 16) || '-'} | Out: ${r.check_out_time?.slice(11, 16) || '-'} | Break: ${r.break_minutes || 0}m`);
    }
    await ctx.reply(lines.join('\n'), { parse_mode: 'Markdown' });
  });

  bot.action('setting:employee', async (ctx) => {
    await ctx.answerCbQuery();
    const employees = await HrisService.getAllEmployees();
    const list = employees.slice(0, 15).map((e) => `• ${e.full_name} (${e.department || 'General'} / ${e.position || 'Staff'})`).join('\n') || 'No employees yet.';
    setPendingInput(ctx.chat.id, ctx.from.id, 'set_employee');
    await ctx.reply(`👤 *Employees*\n${list}\n\nTo add/update your profile, reply within 3 minutes:\n\`Full Name | Department | Position\`\n(or send \`cancel\`)`, { parse_mode: 'Markdown' });
  });

  bot.action('setting:work_hours', async (ctx) => {
    await ctx.answerCbQuery();
    setPendingInput(ctx.chat.id, ctx.from.id, 'set_work_hours');
    await ctx.reply('Send new work hours (HH:mm HH:mm), e.g. `09:00 17:00` (or `cancel`).', { parse_mode: 'Markdown' });
  });

  bot.action('setting:break_hours', async (ctx) => {
    await ctx.answerCbQuery();
    setPendingInput(ctx.chat.id, ctx.from.id, 'set_break_hours');
    await ctx.reply('Send new break hours (HH:mm HH:mm [max_min]), e.g. `12:00 13:00 60` (or `cancel`).', { parse_mode: 'Markdown' });
  });

  // AI switch
  bot.action('ai:on', async (ctx) => {
    await SettingService.setAiEnabled(true, ctx.chat?.type !== 'private' ? ctx.chat.id : null);
    await ctx.answerCbQuery('AI turned ON');
    await renderAiMenu(ctx, true);
  });

  bot.action('ai:off', async (ctx) => {
    await SettingService.setAiEnabled(false, ctx.chat?.type !== 'private' ? ctx.chat.id : null);
    await ctx.answerCbQuery('AI turned OFF');
    await renderAiMenu(ctx, true);
  });

  // Music controls
  bot.action('music:prompt', async (ctx) => {
    await ctx.answerCbQuery();
    setPendingInput(ctx.chat.id, ctx.from.id, 'play_music');
    await ctx.reply('Send a YouTube link to play (or send `cancel`).', { parse_mode: 'Markdown' });
  });

  bot.action('music:pause', async (ctx) => {
    try {
      await MusicService.pause(ctx.chat.id);
      await ctx.answerCbQuery('Paused');
      await renderMusicMenu(ctx, true).catch(() => {});
    } catch (err) {
      await ctx.answerCbQuery(err.message, { show_alert: true });
    }
  });

  bot.action('music:resume', async (ctx) => {
    try {
      await MusicService.resume(ctx.chat.id);
      await ctx.answerCbQuery('Resumed');
      await renderMusicMenu(ctx, true).catch(() => {});
    } catch (err) {
      await ctx.answerCbQuery(err.message, { show_alert: true });
    }
  });

  bot.action('music:skip', async (ctx) => {
    try {
      const res = await MusicService.skip(ctx.chat.id);
      await ctx.answerCbQuery(res.ended ? 'Queue ended' : 'Skipped');
      await renderMusicMenu(ctx, true).catch(() => {});
    } catch (err) {
      await ctx.answerCbQuery(err.message, { show_alert: true });
    }
  });

  bot.action('music:queue', async (ctx) => {
    await ctx.answerCbQuery();
    const snap = MusicService.getQueueSnapshot(ctx.chat.id);
    if (!snap.current && snap.queue.length === 0) {
      await ctx.reply('Queue is empty.');
      return;
    }
    const lines = [];
    if (snap.current) lines.push(`▶️ Now Playing: ${snap.current.title}`);
    for (const item of snap.queue) {
      lines.push(`${item.position}. ${item.title} (${item.duration})`);
    }
    await ctx.reply(lines.join('\n'));
  });

  bot.action('music:stop', async (ctx) => {
    await MusicService.stop(ctx.chat.id);
    await ctx.answerCbQuery('Stopped');
    await renderMusicMenu(ctx, true).catch(() => {});
  });
}
