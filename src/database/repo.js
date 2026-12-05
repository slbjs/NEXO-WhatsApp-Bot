import { Group, Activity, ModLog } from './models.js';
import { logger } from '../utils/logger.js';

const cache = new Map();
const TTL = 60_000;

// Records created by older versions (or other MongoDB-compatible servers) may lack list fields.
const withLists = (doc) => ({ ...doc, moderators: doc.moderators || [], muted: doc.muted || [],
  allowedDomains: doc.allowedDomains || [], badWords: doc.badWords || [], replies: doc.replies || [] });

export async function getGroup(groupId) {
  const hit = cache.get(groupId);
  if (hit && Date.now() - hit.at < TTL) return hit.doc;
  const doc = withLists(await Group.findOneAndUpdate(
    { groupId }, { $setOnInsert: { groupId } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean());
  cache.set(groupId, { doc, at: Date.now() });
  return doc;
}

export async function updateGroup(groupId, update) {
  await getGroup(groupId);
  const doc = withLists(await Group.findOneAndUpdate({ groupId }, update, { returnDocument: 'after', runValidators: true }).lean());
  cache.set(groupId, { doc, at: Date.now() });
  return doc;
}

export const clearGroupCache = () => cache.clear();

export async function audit(event, { groupId = '', actor = '', target = '', detail = '' } = {}) {
  logger.info({ event, groupId, actor, target }, 'audit');
  try {
    await ModLog.create({ event, groupId, actor, target, detail: String(detail).slice(0, 500) });
  } catch (error) {
    logger.error({ error: error.message }, 'Audit write failed');
  }
}

export async function recordActivity(groupId, userId, name) {
  const now = new Date();
  const doc = await Activity.findOneAndUpdate(
    { groupId, userId },
    { $inc: { messageCount: 1 }, $set: { lastActive: now, name: name || '' } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean();
  // XP at most once a minute so flooding does not raise levels.
  if (!doc.lastXpAt || now - doc.lastXpAt >= 60_000) {
    await Activity.updateOne({ _id: doc._id }, { $inc: { xp: 10 }, $set: { lastXpAt: now } });
  }
}

export const levelFor = (xp) => Math.floor(Math.sqrt((xp || 0) / 50));
