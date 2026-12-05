import sharp from 'sharp';
import { BannedUser, WelcomeSetting, GoodbyeSetting, Activity } from '../database/models.js';
import { audit, getGroup } from '../database/repo.js';
import { getMetadata, invalidate, resolveIdentity, botIds } from '../services/groups.js';
import { botIsAdmin } from '../services/permissions.js';
import { welcomeImage } from '../services/images.js';
import { fill } from '../utils/text.js';
import { idsOf, tag } from '../utils/jid.js';
import { logger } from '../utils/logger.js';

export const DEFAULT_WELCOME = '👋 Welcome {user} to *{group}*!\nYou are member #{count}.';
export const DEFAULT_GOODBYE = '👋 {user} left *{group}*.';
const EVENT = { add: 'member.joined', remove: 'member.left', promote: 'member.promoted', demote: 'member.demoted' };

async function profilePicture(sock, jid) {
  try {
    const url = await sock.profilePictureUrl(jid, 'image', 5000);
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    return response.ok ? await sharp(Buffer.from(await response.arrayBuffer())).toBuffer() : null;
  } catch {
    return null;
  }
}

export async function onParticipants(sock, { id: groupId, participants, action }) {
  const before = await getMetadata(sock, groupId).catch(() => null);
  invalidate(groupId);
  const meta = await getMetadata(sock, groupId).catch(() => null);
  if (!meta || !EVENT[action]) return;

  for (const entry of participants) {
    const ids = idsOf(entry);
    if (botIds(sock).some((id) => ids.includes(id))) continue;
    const person = await resolveIdentity(sock, ids, action === 'remove' ? before : meta);
    await audit(EVENT[action], { groupId, target: person.key });
    const mention = person.jid;

    if (action === 'add') {
      const banned = await BannedUser.findOne({ groupId, $or: [{ userId: { $in: person.ids } }, { aliases: { $in: person.ids } }] }).lean();
      if (banned) {
        if (await botIsAdmin(sock, meta)) {
          await sock.groupParticipantsUpdate(groupId, [mention], 'remove');
          await sock.sendMessage(groupId, { text: `🚫 ${tag(mention)} is banned from this group.`, mentions: [mention] });
        }
        continue;
      }
      await Activity.updateOne({ groupId, userId: person.key }, { $set: { joinedAt: new Date() } }, { upsert: true });
    }

    if (action !== 'add' && action !== 'remove') continue;
    const Model = action === 'add' ? WelcomeSetting : GoodbyeSetting;
    const setting = await Model.findOne({ groupId }).lean();
    if (!setting?.enabled) continue;

    const values = { user: tag(mention), group: meta.subject, count: meta.participants.length };
    let text = fill(setting.message || (action === 'add' ? DEFAULT_WELCOME : DEFAULT_GOODBYE), values);
    if (action === 'add' && setting.sendRules) {
      const { rules } = await getGroup(groupId);
      if (rules) text += `\n\n*Group rules*\n${rules}`;
    }
    let image = null;
    if (action === 'add' && setting.image) {
      image = await welcomeImage(await profilePicture(sock, mention), meta.subject, meta.participants.length)
        .catch((error) => { logger.warn({ err: error }, 'Welcome image failed'); return null; });
    }
    await sock.sendMessage(groupId, image ? { image, caption: text, mentions: [mention] } : { text, mentions: [mention] });
  }
}
