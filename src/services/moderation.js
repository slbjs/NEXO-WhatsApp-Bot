import { Warning, BannedUser } from '../database/models.js';
import { audit, getGroup, updateGroup } from '../database/repo.js';
import { botIsAdmin } from './permissions.js';
import { tag } from '../utils/jid.js';
import { UserError } from '../utils/text.js';

export async function activeWarnings(groupId, userId) {
  return Warning.find({ groupId, userId, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] })
    .sort({ createdAt: 1 }).lean();
}

export async function muteUser(groupId, userId, ms) {
  await updateGroup(groupId, { $pull: { muted: { userId } } });
  await updateGroup(groupId, { $push: { muted: { userId, until: ms ? new Date(Date.now() + ms) : null } } });
  await audit('member.muted', { groupId, target: userId });
}

export async function unmuteUser(groupId, ids) {
  await updateGroup(groupId, { $pull: { muted: { userId: { $in: ids } } } });
}

export async function changeParticipant(ctx, jid, action) {
  const [result] = await ctx.sock.groupParticipantsUpdate(ctx.chat, [jid], action);
  if (result && result.status !== '200') {
    throw new UserError(`WhatsApp refused to ${action} that member (code ${result.status}).`);
  }
}

export async function removeMember(ctx, target, reason, actor) {
  if (!target.participant) throw new UserError('That person is not in this group.');
  await changeParticipant(ctx, target.jid, 'remove');
  await audit('member.kicked', { groupId: ctx.chat, actor, target: target.key, detail: reason });
}

export async function banUser(ctx, target, reason, actor) {
  await BannedUser.updateOne(
    { groupId: ctx.chat, userId: target.key },
    { $set: { aliases: target.ids, by: actor, reason } }, { upsert: true },
  );
  await audit('member.banned', { groupId: ctx.chat, actor, target: target.key, detail: reason });
  if (target.participant) await removeMember(ctx, target, reason, actor);
}

export async function issueWarning(ctx, target, reason, actor) {
  const settings = await getGroup(ctx.chat);
  const days = settings.warnExpiryDays;
  await Warning.create({
    groupId: ctx.chat, userId: target.key, reason, by: actor,
    expiresAt: days ? new Date(Date.now() + days * 86_400_000) : null,
  });
  const count = (await activeWarnings(ctx.chat, target.key)).length;
  await audit('warning.issued', { groupId: ctx.chat, actor, target: target.key, detail: reason });
  await ctx.send({
    text: `⚠️ ${tag(target.jid)} warned (${count}/${settings.maxWarnings}): ${reason || 'No reason given'}`,
    mentions: [target.jid],
  });
  if (count < settings.maxWarnings || settings.warnAction === 'none') return count;

  if (settings.warnAction === 'mute') await muteUser(ctx.chat, target.key, 86_400_000);
  else {
    if (!(await botIsAdmin(ctx.sock, ctx.meta))) {
      await ctx.send({ text: 'Warning limit reached, but I need to be admin to act.' });
      return count;
    }
    if (settings.warnAction === 'ban') await banUser(ctx, target, 'Warning limit', 'bot');
    else await removeMember(ctx, target, 'Warning limit', 'bot');
  }
  await Warning.deleteMany({ groupId: ctx.chat, userId: target.key });
  await ctx.send({ text: `🚫 ${tag(target.jid)}: warning limit reached (${settings.warnAction}).`, mentions: [target.jid] });
  return count;
}
