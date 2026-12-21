import { ChatService } from './ChatService.js';

export const ChatController = {
  async index(req, res) {
    try {
      const selectedChatId = req.query.chat_id || '';
      const [chats, logs] = await Promise.all([
        ChatService.getDistinctChats(),
        ChatService.getLogs({ chatId: selectedChatId || null, limit: 100 })
      ]);
      return res.render('chat/index', {
        title: 'Chat Logs & Reply — Bot Telegram',
        activePage: 'chat',
        chats,
        logs,
        selectedChatId,
        message: req.query.msg || null,
        error: req.query.err || null
      });
    } catch (err) {
      return res.status(500).render('chat/index', {
        title: 'Chat Logs & Reply — Bot Telegram',
        activePage: 'chat',
        chats: [],
        logs: [],
        selectedChatId: '',
        error: err.message
      });
    }
  },

  async reply(req, res) {
    try {
      const { chat_id, message_text, reply_to_message_id } = req.body;
      await ChatService.sendReply({
        chatId: String(chat_id).trim(),
        text: String(message_text).trim(),
        replyToMessageId: reply_to_message_id || null,
        senderName: req.session?.user?.full_name || 'Admin'
      });
      return res.redirect(`/chat?chat_id=${encodeURIComponent(chat_id)}&msg=Reply+sent`);
    } catch (err) {
      return res.redirect(`/chat?err=${encodeURIComponent(err.message)}`);
    }
  },

  async forward(req, res) {
    try {
      const { from_chat_id, message_id, to_chat_id } = req.body;
      await ChatService.forwardMessage({
        fromChatId: String(from_chat_id).trim(),
        messageId: Number(message_id),
        toChatId: String(to_chat_id).trim()
      });
      return res.redirect(`/chat?msg=Message+forwarded`);
    } catch (err) {
      return res.redirect(`/chat?err=${encodeURIComponent(err.message)}`);
    }
  }
};
