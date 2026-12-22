import { SettingService } from '../setting/SettingService.js';
import { ChatService } from '../chat/ChatService.js';

const QUESTION_PREFIXES = [
  // English
  'what', 'why', 'how', 'when', 'where', 'who', 'which', 'can ', 'could ', 'would ', 'should ', 'is ', 'are ', 'do ', 'does ', 'please ', 'explain ', 'help ',
  // Indonesian
  'apa', 'apakah', 'kenapa', 'mengapa', 'bagaimana', 'gimana', 'kapan', 'dimana', 'di mana', 'siapa', 'berapa', 'tolong', 'jelaskan', 'bantu', 'bisa ', 'boleh ', 'mohon '
];

export const AiService = {
  isMentionOrReply(text, botUsername = '', isReplyToBot = false) {
    const clean = String(text || '').trim();
    if (!clean || clean.startsWith('/')) return false;
    if (isReplyToBot) return true;
    return Boolean(botUsername && clean.toLowerCase().includes(`@${botUsername.toLowerCase()}`));
  },

  isQuestionMessage(text, botUsername = '', isReplyToBot = false) {
    const clean = String(text || '').trim();
    if (!clean || clean.startsWith('/')) return false;
    if (this.isMentionOrReply(clean, botUsername, isReplyToBot)) return true;
    if (clean.includes('?')) return true;

    const lower = clean.toLowerCase();
    return QUESTION_PREFIXES.some((prefix) => lower.startsWith(prefix));
  },

  async askGroq(prompt, chatId = null) {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      return 'AI is not configured yet. Please set `GROQ_API_KEY` in `.env`.';
    }

    const [model, systemPrompt] = await Promise.all([
      SettingService.get('ai_model', process.env.GROQ_MODEL || 'openai/gpt-oss-120b'),
      SettingService.get(
        'ai_system_prompt',
        'You are a helpful, concise Telegram group assistant. Reply in the same language as the user.'
      )
    ]);

    const messages = [{ role: 'system', content: systemPrompt }];

    if (chatId) {
      try {
        const recent = await ChatService.getRecentContext(chatId, 6);
        for (const item of recent) {
          if (!item.message_text) continue;
          const isBot = item.direction === 'outgoing' || Number(item.is_ai_reply) === 1;
          messages.push({
            role: isBot ? 'assistant' : 'user',
            content: isBot ? item.message_text : `${item.sender_name || 'User'}: ${item.message_text}`
          });
        }
      } catch {
        // Proceed without context if DB lookup fails
      }
    }

    messages.push({ role: 'user', content: String(prompt).trim() });

    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.6,
        max_tokens: 700
      })
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`Groq API error (${response.status}): ${errText.slice(0, 200)}`);
    }

    const data = await response.json();
    const reply = data?.choices?.[0]?.message?.content?.trim();
    if (!reply) {
      throw new Error('Groq API returned an empty response.');
    }
    return reply;
  }
};
