import { getContentType, normalizeMessageContent } from 'baileys';
import { buildContext, textOf } from './context.js';
import { parseCommand, runCommand } from './commands.js';
import { enforce } from '../middleware/security.js';
import { remember, wasSentByBot, recall } from '../services/messages.js';
import { recordActivity } from '../database/repo.js';
import { autoRespond } from '../services/assistant.js';
import { logger } from '../utils/logger.js';

const startedAt = Math.floor(Date.now() / 1000);

export async function handleMessage(sock, msg) {
  const chat = msg.key?.remoteJid;
  if (!chat || !msg.message || chat === 'status@broadcast' || chat.endsWith('@newsletter') || chat.endsWith('@broadcast')) return;
  if (Number(msg.messageTimestamp || 0) < startedAt - 60) return; // ignore backlog
  if (wasSentByBot(msg.key.id)) return;
  const content = normalizeMessageContent(msg.message);
  const type = content && getContentType(content);
  if (!type || ['protocolMessage', 'reactionMessage', 'pollUpdateMessage', 'senderKeyDistributionMessage'].includes(type)) return;

  const parsed = parseCommand(textOf(msg.message));
  // Messages from the linked phone itself count only when they are commands.
  if (msg.key.fromMe && !parsed) return;

  const ctx = await buildContext(sock, msg);
  remember(msg, { sender: ctx.sender.key, name: msg.pushName || '', text: ctx.text.slice(0, 500) });

  if (ctx.isGroup && !msg.key.fromMe) {
    await recordActivity(chat, ctx.sender.key, msg.pushName).catch((e) => logger.warn({ err: e }, 'activity failed'));
    if (await enforce(ctx)) return;
  }
  if (parsed && (await runCommand(ctx, parsed))) return;
  if (!msg.key.fromMe) await autoRespond(ctx);
}

export async function onMessages(sock, { messages, type }) {
  if (type !== 'notify') return;
  for (const msg of messages) {
    // Not awaited, so one slow command does not hold up other chats.
    handleMessage(sock, msg).catch((error) => logger.error({ err: error }, 'Message handling failed'));
  }
}

/** Re-check edited messages so a link cannot be edited in afterwards. */
export async function onMessageUpdates(sock, updates) {
  for (const { key, update } of updates) {
    const edited = update?.message?.editedMessage?.message;
    if (!edited || key.fromMe || !key.remoteJid?.endsWith('@g.us') || !recall(key.id)) continue;
    const ctx = await buildContext(sock, { key, message: edited, messageTimestamp: Date.now() / 1000 });
    await enforce(ctx, { edited: true });
  }
}
