const ADMIN_STATUSES = new Set(['creator', 'administrator']);

export function isGroupChat(ctx) {
  return ['group', 'supergroup'].includes(ctx.chat?.type);
}

/**
 * Dynamically checks whether a user is a group admin or owner via Telegram getChatMember API.
 */
export async function isGroupAdmin(ctx, userId = ctx.from?.id) {
  if (!isGroupChat(ctx) || !userId) return false;
  try {
    const member = await ctx.telegram.getChatMember(ctx.chat.id, userId);
    return ADMIN_STATUSES.has(member.status);
  } catch {
    return false;
  }
}

/**
 * Reusable Telegraf middleware enforcing Group Admin / Owner access only.
 * Verifies the sender's status dynamically on every call using getChatMember.
 */
export function isAdminOnly({ silent = false } = {}) {
  return async (ctx, next) => {
    if (!isGroupChat(ctx)) {
      if (!silent && ctx.reply) {
        await ctx.reply('This moderation command can only be used inside a Telegram group.');
      }
      return;
    }

    const userId = ctx.from?.id;
    const isAdmin = await isGroupAdmin(ctx, userId);
    if (!isAdmin) {
      if (!silent) {
        if (ctx.callbackQuery) {
          await ctx.answerCbQuery('Permission denied: group admins only.', { show_alert: true });
        } else if (ctx.reply) {
          await ctx.reply('⛔ Permission denied: only group admins and owners can use this command.');
        }
      }
      return;
    }

    return next();
  };
}

/**
 * Verifies the bot itself is an admin with the required permissions before moderating.
 * @param {import('telegraf').Context} ctx
 * @param {string[]} requiredRights e.g. ['can_restrict_members', 'can_delete_messages']
 * @returns {Promise<{ ok: boolean, missing: string[], message?: string }>}
 */
export async function checkBotRights(ctx, requiredRights = []) {
  try {
    const botId = ctx.botInfo?.id || (await ctx.telegram.getMe()).id;
    const botMember = await ctx.telegram.getChatMember(ctx.chat.id, botId);

    if (botMember.status !== 'administrator' && botMember.status !== 'creator') {
      return {
        ok: false,
        missing: requiredRights,
        message: '⚠️ I must be promoted to **Group Admin** to perform moderation actions.'
      };
    }

    if (botMember.status === 'creator') {
      return { ok: true, missing: [] };
    }

    const missing = requiredRights.filter((right) => !botMember[right]);
    if (missing.length > 0) {
      return {
        ok: false,
        missing,
        message: `⚠️ Missing bot admin permission(s): \`${missing.join('`, `')}\`.`
      };
    }

    return { ok: true, missing: [] };
  } catch (err) {
    return {
      ok: false,
      missing: requiredRights,
      message: `⚠️ Could not verify bot permissions: ${err.message}`
    };
  }
}

/**
 * Ensures admins, owners, and the bot itself are immune to ban/mute/kick actions.
 */
export async function checkTargetImmunity(ctx, targetUserId) {
  const botId = ctx.botInfo?.id || (await ctx.telegram.getMe()).id;
  if (String(targetUserId) === String(botId)) {
    return { immune: true, reason: 'I cannot moderate myself.' };
  }

  try {
    const member = await ctx.telegram.getChatMember(ctx.chat.id, targetUserId);
    if (ADMIN_STATUSES.has(member.status)) {
      return { immune: true, reason: 'Group admins and owners are immune to moderation actions.' };
    }
    return { immune: false, member };
  } catch (err) {
    return { immune: false, error: err.message };
  }
}
