// Small in-memory store used for retries, .purge and .summarize. Never written to disk.
const byId = new Map();
const byChat = new Map();
const sentByBot = new Set();

export function remember(msg, extra = {}) {
  const { remoteJid, id } = msg.key;
  if (!remoteJid || !id) return;
  byId.set(id, msg.message);
  if (byId.size > 3000) byId.delete(byId.keys().next().value);
  const list = byChat.get(remoteJid) || [];
  list.push({ key: msg.key, ...extra });
  if (list.length > 200) list.shift();
  byChat.set(remoteJid, list);
}

export function markSent(msg) {
  if (!msg?.key?.id) return;
  sentByBot.add(msg.key.id);
  if (sentByBot.size > 3000) sentByBot.delete(sentByBot.values().next().value);
  byId.set(msg.key.id, msg.message);
}

export const wasSentByBot = (id) => sentByBot.has(id);
export const recall = (id) => byId.get(id);
export const recent = (chatId) => byChat.get(chatId) || [];
export function forget(chatId, ids) {
  byChat.set(chatId, recent(chatId).filter((m) => !ids.has(m.key.id)));
}
