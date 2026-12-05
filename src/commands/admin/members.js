import { ROLE, botIsAdmin } from '../../services/permissions.js';
import { Warning, Activity, User } from '../../database/models.js';
import { audit, updateGroup, levelFor } from '../../database/repo.js';
import { activeWarnings, changeParticipant, issueWarning, muteUser, removeMember, unmuteUser } from '../../services/moderation.js';
import { getMetadata, resolveIdentity, isOwnerIds, botIds } from '../../services/groups.js';
import { tag, pnJid } from '../../utils/jid.js';
import { UserError, parseDuration } from '../../utils/text.js';
import { formatDate } from '../../utils/time.js';
import { RateWindow } from '../../utils/ratelimit.js';

const repLimit = new RateWindow(3_600_000);
const cmd = (def) => ({ category: 'Member Management', group: true, ...def });
const say = (ctx, target, text) => ctx.reply(text.replace('{u}', tag(target.jid)), { mentions: [target.jid] });

async function tagEveryone(ctx, visible) {
  const members = ctx.meta.participants.map((p) => p.id);
  const message = ctx.argText || (ctx.quoted && !visible ? ctx.quoted.conversation || ctx.quoted.extendedTextMessage?.text : '') || 'Attention everyone';
  const text = visible ? `📢 ${message}\n\n${members.map(tag).join(' ')}` : message;
  await ctx.send({ text, mentions: members });
}

export default [
  cmd({
    name: 'kick', role: ROLE.admin, botAdmin: true, usage: '@user [reason]', desc: 'Remove a member', example: '.kick @user spam',
    run: async (ctx) => {
      const target = await ctx.target();
      await removeMember(ctx, target, ctx.reason(), ctx.sender.key);
      await say(ctx, target, '✅ {u} removed.');
    },
  }),
  cmd({
    name: 'add', role: ROLE.admin, botAdmin: true, usage: '<number>', desc: 'Add a number (country code first)', example: '.add 94771234567',
    run: async (ctx) => {
      const number = ctx.argText.replace(/[\s+()-]/g, '');
      if (!/^[1-9]\d{8,14}$/.test(number)) throw new UserError('Give the number with country code, e.g. .add 94771234567');
      const [found] = (await ctx.sock.onWhatsApp(pnJid(number))) || [];
      if (!found?.exists) throw new UserError('That number is not on WhatsApp.');
      const [result] = await ctx.sock.groupParticipantsUpdate(ctx.chat, [found.jid], 'add');
      if (result?.status === '409') throw new UserError('Already a member.');
      if (result && result.status !== '200') {
        throw new UserError(`WhatsApp did not allow the add (code ${result.status}). Their privacy settings may block it; send them the invite link (.grouplink).`);
      }
      await audit('member.added', { groupId: ctx.chat, actor: ctx.sender.key, target: found.jid });
      await ctx.reply('✅ Member added.');
    },
  }),
  ...['promote', 'demote'].map((action) => cmd({
    name: action, role: ROLE.admin, botAdmin: true, usage: '@user', desc: `${action === 'promote' ? 'Make' : 'Remove'} group admin`,
    run: async (ctx) => {
      // Admins may promote or demote peers; owner and bot are checked below.
      const target = await ctx.target({ guard: false });
      if (!target.participant) throw new UserError('That person is not in this group.');
      if (action === 'demote' && (isOwnerIds(target.ids) || botIds(ctx.sock).some((i) => target.ids.includes(i)))) {
        throw new UserError('The owner and the bot are protected.');
      }
      await changeParticipant(ctx, target.jid, action);
      await audit(`member.${action}d`, { groupId: ctx.chat, actor: ctx.sender.key, target: target.key });
      await say(ctx, target, `✅ {u} ${action}d.`);
    },
  })),
  cmd({
    name: 'warn', role: ROLE.moderator, usage: '@user [reason]', desc: 'Give a warning', example: '.warn @user off topic',
    run: async (ctx) => {
      const target = await ctx.target();
      await issueWarning(ctx, target, ctx.reason(), ctx.sender.key);
    },
  }),
  cmd({
    name: 'warnings', usage: '[@user]', desc: 'Show active warnings',
    run: async (ctx) => {
      const target = (await ctx.target({ guard: false, required: false })) || ctx.sender;
      if (target.key !== ctx.sender.key) ctx.needRole(ROLE.moderator);
      const list = await activeWarnings(ctx.chat, target.key);
      const lines = list.map((w, i) => `${i + 1}. ${w.reason || 'No reason'} (${formatDate(w.createdAt, false)})`);
      await say(ctx, target, `{u} has ${list.length} active warning(s).\n${lines.join('\n')}`.trim());
    },
  }),
  cmd({
    name: 'resetwarn', role: ROLE.admin, usage: '@user', desc: 'Clear warnings',
    run: async (ctx) => {
      const target = await ctx.target({ guard: false });
      await Warning.deleteMany({ groupId: ctx.chat, userId: { $in: target.ids } });
      await audit('warning.reset', { groupId: ctx.chat, actor: ctx.sender.key, target: target.key });
      await say(ctx, target, '✅ Warnings cleared for {u}.');
    },
  }),
  cmd({
    name: 'mute', role: ROLE.moderator, usage: '@user [10m|2h|1d]', desc: 'Delete this member\'s messages (bot-enforced)', example: '.mute @user 30m',
    run: async (ctx) => {
      if (!(await botIsAdmin(ctx.sock, ctx.meta))) throw new UserError('Make me a group admin first.');
      const target = await ctx.target();
      const duration = ctx.args.find((a) => parseDuration(a));
      await muteUser(ctx.chat, target.key, duration ? parseDuration(duration) : 0);
      await say(ctx, target, `🔇 {u} muted ${duration ? `for ${duration}` : 'until .unmute'}.`);
    },
  }),
  cmd({
    name: 'unmute', role: ROLE.moderator, usage: '@user', desc: 'Lift a mute',
    run: async (ctx) => {
      const target = await ctx.target({ guard: false });
      await unmuteUser(ctx.chat, target.ids);
      await say(ctx, target, '🔊 {u} unmuted.');
    },
  }),
  cmd({ name: 'tagall', role: ROLE.admin, usage: '[message]', desc: 'Mention everyone visibly', run: (ctx) => tagEveryone(ctx, true) }),
  cmd({ name: 'hidetag', role: ROLE.admin, usage: '[message]', desc: 'Notify everyone without listing names', run: (ctx) => tagEveryone(ctx, false) }),
  cmd({
    name: 'listmembers', role: ROLE.admin, desc: 'List all members',
    run: async (ctx) => {
      const members = ctx.meta.participants.map((p) => p.id);
      const lines = ctx.meta.participants.map((p, i) => `${i + 1}. ${tag(p.id)}${p.admin ? ' (admin)' : ''}`);
      await ctx.reply(`*Members*\n${lines.join('\n')}`, { mentions: members });
    },
  }),
  cmd({
    name: 'membercount', desc: 'Count members',
    run: async (ctx) => {
      const meta = await getMetadata(ctx.sock, ctx.chat, { fresh: true });
      await ctx.reply(`👥 ${meta.participants.length} members.`);
    },
  }),
  cmd({
    name: 'profile', usage: '[@user]', desc: 'Show a member profile',
    run: async (ctx) => {
      const target = (await ctx.target({ guard: false, required: false })) || (await resolveIdentity(ctx.sock, ctx.sender.ids, ctx.meta));
      const [activity, user, warnings] = await Promise.all([
        Activity.findOne({ groupId: ctx.chat, userId: target.key }).lean(),
        User.findOne({ userId: target.key }).lean(),
        activeWarnings(ctx.chat, target.key),
      ]);
      await say(ctx, target, [
        '*Profile* {u}',
        `Role: ${target.participant?.admin ? 'Admin' : ctx.settings.moderators.some((m) => target.ids.includes(m)) ? 'Moderator' : 'Member'}`,
        `Joined: ${activity?.joinedAt ? formatDate(activity.joinedAt, false) : 'before the bot started tracking'}`,
        `Messages: ${activity?.messageCount || 0}`,
        `Level: ${levelFor(activity?.xp)}`,
        `Warnings: ${warnings.length}`,
        `Reputation: ${user?.reputation || 0}`,
      ].join('\n'));
    },
  }),
  cmd({
    name: 'rep', usage: '@user', desc: 'Give +1 reputation (once an hour per person)',
    run: async (ctx) => {
      const target = await ctx.target({ guard: false });
      if (target.ids.some((i) => ctx.sender.ids.includes(i))) throw new UserError('You cannot rep yourself.');
      if (!target.participant) throw new UserError('That person is not in this group.');
      if (repLimit.hit(`${ctx.sender.key}|${target.key}`) > 1) throw new UserError('You already did that within the last hour.');
      const user = await User.findOneAndUpdate({ userId: target.key }, { $inc: { reputation: 1 } }, { upsert: true, returnDocument: 'after' }).lean();
      await say(ctx, target, `⭐ {u} now has ${user.reputation} reputation.`);
    },
  }),
  ...['addmod', 'delmod'].map((name) => cmd({
    name, role: ROLE.admin, category: 'Admin Commands', usage: '@user', desc: `${name === 'addmod' ? 'Add' : 'Remove'} a bot moderator`,
    run: async (ctx) => {
      const target = await ctx.target({ guard: false });
      await updateGroup(ctx.chat, name === 'addmod'
        ? { $addToSet: { moderators: target.key } }
        : { $pull: { moderators: { $in: target.ids } } });
      await audit(name, { groupId: ctx.chat, actor: ctx.sender.key, target: target.key });
      await say(ctx, target, name === 'addmod' ? '✅ {u} is now a moderator.' : '✅ {u} is no longer a moderator.');
    },
  })),
  cmd({
    name: 'mods', category: 'Admin Commands', desc: 'List bot moderators',
    run: (ctx) => ctx.reply(ctx.settings.moderators.length ? `*Moderators*\n${ctx.settings.moderators.map(tag).join('\n')}` : 'No moderators.', { mentions: ctx.settings.moderators }),
  }),
];
