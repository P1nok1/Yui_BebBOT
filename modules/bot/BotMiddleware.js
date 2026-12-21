import { SettingService } from '../setting/SettingService.js';

const MEMBERSHIP_CACHE_TTL_MS = 60_000;
const membershipCache = new Map();

const OWNER_BOOTSTRAP_COMMANDS = ['/setgroup', '/setstream', '/groups', '/id'];

export function invalidateMembershipCache(chatId = null, userId = null) {
  if (!chatId && !userId) {
    membershipCache.clear();
    return;
  }
  for (const key of membershipCache.keys()) {
    if ((chatId && key.startsWith(`${chatId}:`)) || (userId && key.endsWith(`:${userId}`))) {
      membershipCache.delete(key);
    }
  }
}

function getCommandPrefix(text = '') {
  const first = String(text || '').trim().split(/\s+/)[0] || '';
  return first.split('@')[0].toLowerCase();
}

function isBotOwner(userId) {
  const ownerId = String(process.env.TELEGRAM_ID || '').trim();
  return ownerId !== '' && String(userId) === ownerId;
}

export function createGroupGateMiddleware() {
  return async (ctx, next) => {
    // Always let membership updates through and invalidate cache
    if (ctx.updateType === 'my_chat_member' || ctx.updateType === 'chat_member') {
      const chatId = ctx.chat?.id;
      const userId = ctx.chatMember?.new_chat_member?.user?.id || ctx.myChatMember?.new_chat_member?.user?.id;
      invalidateMembershipCache(chatId, userId);
      return next();
    }

    const groupOnly = await SettingService.getBool('group_access_only', true);
    if (!groupOnly) {
      return next();
    }

    const userId = ctx.from?.id;
    const text = ctx.message?.text || '';
    const cmd = getCommandPrefix(text);

    if (userId && isBotOwner(userId) && OWNER_BOOTSTRAP_COMMANDS.includes(cmd)) {
      return next();
    }

    const activeGroups = await SettingService.getAllowedGroups(true);
    if (activeGroups.length === 0) {
      if (userId && isBotOwner(userId)) {
        return next();
      }
      if (ctx.reply) {
        await ctx.reply('Access denied: no authorized group has been registered yet. Ask the bot owner to run /setgroup inside a group.');
      }
      return;
    }

    const currentChatId = ctx.chat?.id ? String(ctx.chat.id) : null;
    if (currentChatId && activeGroups.some((g) => String(g.chat_id) === currentChatId)) {
      return next();
    }

    if (!userId) return;

    const now = Date.now();
    for (const group of activeGroups) {
      const cacheKey = `${group.chat_id}:${userId}`;
      const cached = membershipCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        if (cached.allowed) return next();
        continue;
      }

      try {
        const member = await ctx.telegram.getChatMember(String(group.chat_id), userId);
        const allowed = ['creator', 'administrator', 'member'].includes(member.status);
        membershipCache.set(cacheKey, { allowed, expiresAt: now + MEMBERSHIP_CACHE_TTL_MS });
        if (allowed) return next();
      } catch {
        membershipCache.set(cacheKey, { allowed: false, expiresAt: now + MEMBERSHIP_CACHE_TTL_MS });
      }
    }

    if (ctx.callbackQuery) {
      await ctx.answerCbQuery('Access denied: join an authorized group first.', { show_alert: true });
    } else if (ctx.reply) {
      await ctx.reply('Access denied: this bot is restricted to members of authorized groups.');
    }
  };
}
