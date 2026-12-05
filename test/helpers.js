process.env.BOT_OWNER_NUMBER = '94770000001';
process.env.LOG_LEVEL = 'silent';
process.env.OPENAI_API_KEY = '';

export const GROUP = '120363000000000001@g.us';
export const pn = (n) => `${n}@s.whatsapp.net`;
export const U = {
  bot: pn('94770000000'), owner: pn('94770000001'), admin: pn('94770000002'),
  mod: pn('94770000003'), alice: pn('94770000004'), bob: pn('94770000005'),
};
export const TEST_DB = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/nexo_test';

export function fakeSock() {
  const member = (id, admin = null) => ({ id, admin });
  const sock = {
    user: { id: '94770000000:5@s.whatsapp.net' },
    sent: [], calls: [], n: 0,
    meta: {
      id: GROUP, subject: 'Test Group', desc: 'demo', creation: 1700000000,
      participants: [member(U.bot, 'admin'), member(U.owner), member(U.admin, 'admin'), member(U.mod), member(U.alice), member(U.bob)],
    },
    groupMetadata: async () => structuredClone(sock.meta),
    sendMessage: async (jid, content, options) => {
      sock.sent.push({ jid, content, options });
      return { key: { id: `OUT${++sock.n}`, remoteJid: jid, fromMe: true }, message: {} };
    },
    onWhatsApp: async (jid) => [{ jid, exists: true }],
    groupParticipantsUpdate: async (...a) => { sock.calls.push(['participants', ...a]); return [{ status: '200', jid: a[1][0] }]; },
    profilePictureUrl: async () => { throw new Error('none'); },
    groupInviteCode: async () => 'CODE1',
    groupRevokeInvite: async () => 'CODE2',
  };
  for (const name of ['groupSettingUpdate', 'groupUpdateSubject', 'groupUpdateDescription', 'updateProfilePicture']) {
    sock[name] = async (...a) => { sock.calls.push([name, ...a]); };
  }
  sock.texts = () => sock.sent.map((s) => s.content.text || s.content.caption || '').join('\n');
  return sock;
}

let seq = 0;
export function message(from, text, { chat = GROUP, mention, quoted, quotedFrom, fromMe = false, content } = {}) {
  const contextInfo = {};
  if (mention) contextInfo.mentionedJid = [mention];
  if (quoted) Object.assign(contextInfo, { quotedMessage: quoted, participant: quotedFrom, stanzaId: 'Q1' });
  const group = chat.endsWith('@g.us');
  return {
    key: { id: `IN${++seq}`, remoteJid: chat, fromMe, ...(group ? { participant: from } : {}) },
    message: content || { extendedTextMessage: { text, contextInfo } },
    messageTimestamp: Math.floor(Date.now() / 1000),
    pushName: 'Tester',
  };
}
