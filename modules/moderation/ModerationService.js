import { ModerationRepository } from './ModerationRepository.js';

const FLOOD_WINDOW_MS = 3_000;
const FLOOD_MAX_MESSAGES = 5;
const DUP_WINDOW_MS = 30_000;
const DUP_MAX_REPEATS = 3;
const STRIKE_WINDOW_MS = 5 * 60_000;
const AUTO_MUTE_SECONDS = 10 * 60;

const DEFAULT_SPAM_KEYWORDS = [
  'free crypto',
  'guaranteed profit',
  'airdrop claim',
  'double your btc',
  'judi online',
  'slot gacor',
  'maxwin',
  'pinjol ilegal'
];

const LINK_REGEX = /(https?:\/\/\S+|www\.\S+|t\.me\/\S+|bit\.ly\/\S+)/i;

// In-memory runtime trackers keyed by `${chatId}:${userId}`
const messageHistory = new Map();
const slowmodeCooldowns = new Map();
const spamStrikes = new Map();

export function getDisplayName(user) {
  if (!user) return 'Unknown';
  const full = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return full || user.username || String(user.id);
}

export function formatUserTag(user) {
  if (!user) return 'Unknown';
  if (user.username) return `@${user.username.replace(/^@/, '')}`;
  return `${getDisplayName(user)} (${user.id})`;
}

export function parseDuration(input) {
  if (!input) return null;
  const raw = String(input).trim().toLowerCase();
  if (['perm', 'permanent', 'forever'].includes(raw)) return null;
  const match = raw.match(/^(\d+)\s*(s|sec|secs|m|min|mins|h|hr|hrs|d|day|days|w|week|weeks)$/);
  if (!match) return undefined; // Not a valid duration token

  const amount = Number(match[1]);
  const unit = match[2];
  if (amount <= 0) return undefined;

  if (unit.startsWith('s')) return amount;
  if (unit.startsWith('m')) return amount * 60;
  if (unit.startsWith('h')) return amount * 3600;
  if (unit.startsWith('d')) return amount * 86400;
  if (unit.startsWith('w')) return amount * 604800;
  return undefined;
}

export function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return 'permanent';
  if (seconds % 604800 === 0) return `${seconds / 604800}w`;
  if (seconds % 86400 === 0) return `${seconds / 86400}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

function getKey(chatId, userId) {
  return `${chatId}:${userId}`;
}

export const ModerationService = {
  AUTO_MUTE_SECONDS,

  async getSettings(chatId) {
    const row = await ModerationRepository.getSettings(chatId);
    return {
      chat_id: String(chatId),
      slowmode_seconds: Number(row?.slowmode_seconds || 0),
      antispam_enabled: Boolean(row?.antispam_enabled),
      antispam_keywords: row?.antispam_keywords || '',
      allow_links: Boolean(row?.allow_links),
      log_chat_id: row?.log_chat_id || null
    };
  },

  async setSlowMode(chatId, seconds, actorId) {
    return ModerationRepository.upsertSettings(
      chatId,
      { slowmode_seconds: Math.max(0, Number(seconds || 0)) },
      actorId
    );
  },

  async setAntiSpam(chatId, enabled, actorId) {
    return ModerationRepository.upsertSettings(
      chatId,
      { antispam_enabled: enabled ? 1 : 0 },
      actorId
    );
  },

  async setAllowLinks(chatId, allow, actorId) {
    return ModerationRepository.upsertSettings(
      chatId,
      { allow_links: allow ? 1 : 0 },
      actorId
    );
  },

  async logAction(payload) {
    return ModerationRepository.logAction(payload).catch((err) => {
      console.error('[Moderation] Failed to log action:', err.message);
      return null;
    });
  },

  async createSpamReport(payload) {
    return ModerationRepository.createSpamReport(payload);
  },

  /**
   * Resolves a moderation target user from reply, text_mention, numeric ID, or @username (via chat_logs).
   * Returns { target, remainingArgs } or { target: null, error }.
   */
  async resolveTarget(ctx, args = []) {
    const replyUser = ctx.message?.reply_to_message?.from;
    if (replyUser) {
      return {
        target: {
          id: replyUser.id,
          username: replyUser.username || null,
          name: getDisplayName(replyUser)
        },
        remainingArgs: args
      };
    }

    // Check Telegram text_mention entity (users without @username)
    const entities = ctx.message?.entities || [];
    const mentionEntity = entities.find((e) => e.type === 'text_mention' && e.user);
    if (mentionEntity?.user) {
      const u = mentionEntity.user;
      return {
        target: {
          id: u.id,
          username: u.username || null,
          name: getDisplayName(u)
        },
        remainingArgs: args.slice(1)
      };
    }

    const first = args[0];
    if (!first) {
      return {
        target: null,
        error: 'Reply to a user message or provide `@username` / numeric user ID.'
      };
    }

    // Numeric user ID
    if (/^\d{5,15}$/.test(first)) {
      return {
        target: {
          id: Number(first),
          username: null,
          name: String(first)
        },
        remainingArgs: args.slice(1)
      };
    }

    // @username lookup in recent chat_logs
    if (first.startsWith('@')) {
      const found = await ModerationRepository.findUserByUsername(ctx.chat.id, first);
      if (found) {
        return {
          target: {
            id: Number(found.id),
            username: found.username || first.slice(1),
            name: found.name || first
          },
          remainingArgs: args.slice(1)
        };
      }
      return {
        target: null,
        error: `Could not resolve \`${first}\` (not seen in recent chat logs). Please **reply** to one of their messages or pass their numeric user ID.`
      };
    }

    return {
      target: null,
      error: 'Reply to a user message or provide `@username` / numeric user ID.'
    };
  },

  /**
   * Checks per-member slow mode cooldown. Admins should be bypassed by the caller.
   * Returns { blocked: false } or { blocked: true, waitSeconds }.
   */
  checkSlowMode(chatId, userId, slowmodeSeconds) {
    if (!slowmodeSeconds || slowmodeSeconds <= 0) return { blocked: false };
    const key = getKey(chatId, userId);
    const now = Date.now();
    const lastTs = slowmodeCooldowns.get(key) || 0;
    const elapsedMs = now - lastTs;
    const requiredMs = slowmodeSeconds * 1000;

    if (elapsedMs < requiredMs) {
      return {
        blocked: true,
        waitSeconds: Math.ceil((requiredMs - elapsedMs) / 1000)
      };
    }

    slowmodeCooldowns.set(key, now);
    return { blocked: false };
  },

  /**
   * Runs aggressive anti-spam detection: flood, duplicate text, links, and spam keywords.
   * Returns { flagged: false } or { flagged: true, reason, shouldMute }.
   */
  checkAntiSpam(chatId, userId, text, settings) {
    if (!settings?.antispam_enabled) return { flagged: false };

    const now = Date.now();
    const key = getKey(chatId, userId);
    const normalizedText = String(text || '').trim().toLowerCase();

    const hist = (messageHistory.get(key) || []).filter((m) => now - m.ts <= DUP_WINDOW_MS);
    hist.push({ ts: now, text: normalizedText });
    messageHistory.set(key, hist);

    let reason = null;

    // 1. Rapid message flooding (>5 messages in 3 seconds)
    const recentFloodCount = hist.filter((m) => now - m.ts <= FLOOD_WINDOW_MS).length;
    if (recentFloodCount > FLOOD_MAX_MESSAGES) {
      reason = `message flooding (${recentFloodCount} msgs in 3s)`;
    }

    // 2. Duplicate/repeated text spam (>=3 identical non-empty messages in 30s)
    if (!reason && normalizedText.length >= 2) {
      const dupCount = hist.filter((m) => m.text === normalizedText).length;
      if (dupCount >= DUP_MAX_REPEATS) {
        reason = 'repeated/duplicate spam';
      }
    }

    // 3. Unauthorized links
    if (!reason && !settings.allow_links && LINK_REGEX.test(normalizedText)) {
      reason = 'unauthorized link';
    }

    // 4. Blacklisted spam keywords
    if (!reason && normalizedText) {
      const customKeywords = String(settings.antispam_keywords || '')
        .split(',')
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
      const keywords = [...DEFAULT_SPAM_KEYWORDS, ...customKeywords];
      const hit = keywords.find((kw) => normalizedText.includes(kw));
      if (hit) {
        reason = `blacklisted keyword ("${hit}")`;
      }
    }

    if (!reason) return { flagged: false };

    const strikeInfo = spamStrikes.get(key);
    const count = strikeInfo && now - strikeInfo.lastTs <= STRIKE_WINDOW_MS
      ? strikeInfo.count + 1
      : 1;
    spamStrikes.set(key, { count, lastTs: now });

    return {
      flagged: true,
      reason,
      strikeCount: count,
      shouldMute: count >= 2
    };
  }
};
