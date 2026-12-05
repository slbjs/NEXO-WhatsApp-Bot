import { RateWindow } from '../utils/ratelimit.js';
import { ROLE, botIsAdmin } from '../services/permissions.js';
import { issueWarning, muteUser, removeMember } from '../services/moderation.js';
import { classifySpam } from '../services/ai.js';
import { Activity } from '../database/models.js';
import { audit } from '../database/repo.js';
import { tag } from '../utils/jid.js';
import { logger } from '../utils/logger.js';

const flood = new RateWindow(10_000);
const dupes = new Map();
const lastSent = new Map();
const warnCooldown = new RateWindow(30_000);
const aiChecks = new RateWindow(60_000);

const TLDS = 'com|net|org|io|me|co|lk|in|info|biz|xyz|app|dev|gg|ly|to|tv|link|shop|online|site|club|top|live|ai|uk|us';
const LINK = new RegExp(
  `(?:https?:\\/\\/|www\\.)[^\\s<>"]+|(?<![@\\w.-])(?:[a-z0-9-]+\\.)+(?:${TLDS})(?![\\w-])(?:\\/[^\\s<>"]*)?`, 'gi');

export function extractDomains(text) {
  return (text.match(LINK) || []).map((match) => {
    const link = match.replace(/[.,;:!?'")\]}*_~]+$/, ''); // sentence punctuation
    try {
      return new URL(/^https?:\/\//i.test(link) ? link : `http://${link}`).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return link.toLowerCase();
    }
  });
}

export const domainAllowed = (domain, allowed) => allowed.some((a) => domain === a || domain.endsWith(`.${a}`));

export function hasBadWord(text, words) {
  const clean = text.normalize('NFC').toLowerCase();
  return words.some((word) => {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escaped}(?![\\p{L}\\p{M}\\p{N}])`, 'u').test(clean);
  });
}

function duplicateCount(key, text) {
  const now = Date.now();
  const previous = dupes.get(key);
  const count = previous && previous.text === text && now - previous.at < 60_000 ? previous.count + 1 : 1;
  dupes.delete(key);
  dupes.set(key, { text, at: now, count });
  if (dupes.size > 5000) dupes.delete(dupes.keys().next().value);
  return count;
}

export function resetSecurity() {
  flood.map.clear(); warnCooldown.map.clear(); dupes.clear(); lastSent.clear();
}

async function remove(ctx) {
  await ctx.sock.sendMessage(ctx.chat, { delete: ctx.msg.key });
  await audit('message.deleted', { groupId: ctx.chat, target: ctx.sender.key, actor: 'bot' });
}

async function punish(ctx, reason, action = 'warn') {
  // One penalty per person per 30 s, so a burst does not use up every warning.
  if (warnCooldown.hit(`${ctx.chat}|${ctx.sender.key}`) > 1) return;
  if (action === 'warn') await issueWarning(ctx, ctx.sender, reason, 'bot');
  else if (action === 'mute') {
    await muteUser(ctx.chat, ctx.sender.key, 10 * 60_000);
    await ctx.send({ text: `🔇 ${tag(ctx.sender.jid)} muted for 10 minutes: ${reason}`, mentions: [ctx.sender.jid] });
  } else if (action === 'kick') await removeMember(ctx, ctx.sender, reason, 'bot');
}

/** Returns true when the message was handled (removed) and must not be processed further. */
export async function enforce(ctx, { edited = false } = {}) {
  const { settings, sender, chat } = ctx;
  if (!settings) return false;
  const key = `${chat}|${sender.key}`;
  const muted = settings.muted.some((m) => sender.ids.includes(m.userId) && (!m.until || m.until > new Date()));
  // Moderators and above are exempt from every filter.
  if (ctx.role >= ROLE.moderator) return false;

  const active = muted || settings.antilink || settings.antispam || settings.antiflood
    || settings.antibadword || settings.antibot || settings.aispam || settings.slowmode;
  if (!active) return false;

  try {
    if (!(await botIsAdmin(ctx.sock, ctx.meta))) return false;
    if (muted) { await remove(ctx); return true; }

    if (settings.slowmode && !edited) {
      const now = Date.now();
      if (now - (lastSent.get(key) || 0) < settings.slowmode * 1000) { await remove(ctx); return true; }
      lastSent.set(key, now);
      if (lastSent.size > 5000) lastSent.delete(lastSent.keys().next().value);
    }

    const domains = extractDomains(ctx.text).filter((d) => !domainAllowed(d, settings.allowedDomains));
    if (settings.antilink && domains.length) {
      await remove(ctx);
      await punish(ctx, 'Unauthorized link');
      return true;
    }

    if (settings.antibadword && hasBadWord(ctx.text, settings.badWords)) {
      await remove(ctx);
      await punish(ctx, 'Blocked word');
      return true;
    }

    if (settings.antiflood && !edited) {
      const count = flood.hit(key, Date.now(), settings.floodWindow * 1000);
      if (count > settings.floodMax) {
        await remove(ctx);
        await punish(ctx, 'Flooding', settings.floodAction);
        return true;
      }
    }

    if (settings.antispam && !edited && ctx.text.length >= 3) {
      if (duplicateCount(key, ctx.text.trim().toLowerCase()) >= 3) {
        await remove(ctx);
        await punish(ctx, 'Repeated message');
        return true;
      }
    }

    // Heuristic: a link posted within two minutes of joining looks automated. Alerts only.
    if (settings.antibot && domains.length) {
      const activity = await Activity.findOne({ groupId: chat, userId: sender.key }).lean();
      if (activity?.joinedAt && Date.now() - activity.joinedAt < 120_000) {
        const admins = ctx.meta.participants.filter((p) => p.admin).map((p) => p.id);
        await ctx.send({ text: `🤖 Suspicious: ${tag(sender.jid)} posted a link right after joining. Admins please check.`, mentions: [sender.jid, ...admins] });
        await audit('antibot.alert', { groupId: chat, target: sender.key });
      }
    }

    if (settings.aispam && ctx.text.length >= 40 && aiChecks.hit(chat) <= 5 && (await classifySpam(ctx.text))) {
      await ctx.reply('⚠️ This message looks like spam or a scam. Be careful. Admins can review it.');
      await audit('aispam.flag', { groupId: chat, target: sender.key });
    }
  } catch (error) {
    logger.warn({ err: error }, 'Security check failed');
  }
  return false;
}
