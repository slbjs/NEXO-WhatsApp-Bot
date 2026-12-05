import { downloadMediaMessage, getContentType, normalizeMessageContent } from 'baileys';
import { isGroup, normalize } from '../utils/jid.js';
import { getMetadata, resolveIdentity } from '../services/groups.js';
import { ROLE, roleOf, assertCanTarget } from '../services/permissions.js';
import { getGroup } from '../database/repo.js';
import { UserError } from '../utils/text.js';
import { logger } from '../utils/logger.js';

export function textOf(message) {
  const content = normalizeMessageContent(message);
  if (!content) return '';
  return content.conversation || content.extendedTextMessage?.text || content.imageMessage?.caption
    || content.videoMessage?.caption || content.documentMessage?.caption || '';
}

export function contextInfoOf(message) {
  const content = normalizeMessageContent(message);
  const type = content && getContentType(content);
  return (type && content[type]?.contextInfo) || {};
}

export async function buildContext(sock, msg) {
  const chat = msg.key.remoteJid;
  const group = isGroup(chat);
  const meta = group ? await getMetadata(sock, chat) : null;
  const fromMe = !!msg.key.fromMe;
  const rawIds = fromMe
    ? [sock.user?.id, sock.user?.lid]
    : group ? [msg.key.participant, msg.key.participantAlt] : [chat, msg.key.remoteJidAlt];
  const sender = await resolveIdentity(sock, rawIds.filter(Boolean), meta);
  sender.fromMe = fromMe;
  const settings = group ? await getGroup(chat) : null;
  const info = contextInfoOf(msg.message);

  const ctx = {
    sock, msg, chat, meta, sender, settings, info,
    isGroup: group,
    role: roleOf(sender, settings),
    text: textOf(msg.message),
    args: [],
    argText: '',
    command: '',
    quoted: info.quotedMessage || null,
    quotedKey: info.stanzaId
      ? { remoteJid: chat, id: info.stanzaId, participant: info.participant, fromMe: false }
      : null,
  };

  ctx.reply = (text, extra = {}) => sock.sendMessage(chat, { text, ...extra }, { quoted: msg });
  ctx.send = (content, options) => sock.sendMessage(chat, content, options);

  /** Target from @mention, quoted message, or a typed phone number. */
  ctx.target = async ({ guard = true, required = true } = {}) => {
    let id = info.mentionedJid?.[0] || (ctx.quoted ? info.participant : null);
    if (!id) {
      const number = ctx.args.find((a) => /^\+?\d{9,15}$/.test(a));
      if (number) id = `${number.replace(/\D/g, '')}@s.whatsapp.net`;
    }
    if (!id) {
      if (!required) return null;
      throw new UserError('Mention a member, reply to their message, or give their number.');
    }
    const target = await resolveIdentity(sock, [normalize(id)], meta);
    if (guard) assertCanTarget(sock, ctx.role, target, settings);
    return target;
  };

  /** Command text with @mentions and phone numbers removed (used for reasons). */
  ctx.reason = () => ctx.args.filter((a) => !/^@\d+$/.test(a) && !/^\+?\d{9,15}$/.test(a)).join(' ').slice(0, 200);

  /** Buffer of attached or quoted media of one of the given kinds. */
  ctx.media = async (kinds, maxBytes = 16 * 1048576) => {
    for (const source of [msg.message, ctx.quoted]) {
      const content = normalizeMessageContent(source);
      const type = content && getContentType(content);
      if (!type || !kinds.includes(type)) continue;
      const node = content[type];
      if (Number(node.fileLength || 0) > maxBytes) throw new UserError('That file is too large.');
      const buffer = await downloadMediaMessage(
        { key: source === msg.message ? msg.key : ctx.quotedKey, message: content },
        'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage },
      );
      return { buffer, type, node };
    }
    return null;
  };

  ctx.needRole = (role) => {
    if (ctx.role < role) throw new UserError(`Only ${Object.keys(ROLE)[role]}s can do that.`);
  };

  return ctx;
}
