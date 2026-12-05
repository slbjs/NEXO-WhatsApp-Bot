import { ROLE, botIsAdmin } from '../../services/permissions.js';
import { BannedUser } from '../../database/models.js';
import { audit, updateGroup } from '../../database/repo.js';
import { banUser } from '../../services/moderation.js';
import { recent, forget } from '../../services/messages.js';
import { tag } from '../../utils/jid.js';
import { UserError } from '../../utils/text.js';

const cmd = (def) => ({ category: 'Moderation', group: true, role: ROLE.admin, ...def });
const sec = (def) => cmd({ category: 'Security', ...def });

function parseOnOff(value) {
  const v = (value || '').toLowerCase();
  if (v !== 'on' && v !== 'off') throw new UserError('Use "on" or "off".');
  return v === 'on';
}

async function save(ctx, update, message) {
  await updateGroup(ctx.chat, update);
  await audit('group.settings', { groupId: ctx.chat, actor: ctx.sender.key, detail: `${ctx.command} ${ctx.argText}` });
  await ctx.reply(`✅ ${message}`);
}

const toggle = (name, desc) => sec({
  name, usage: 'on|off', desc,
  run: async (ctx) => {
    const value = parseOnOff(ctx.args[0]);
    if (value && !(await botIsAdmin(ctx.sock, ctx.meta)) && name !== 'aispam') throw new UserError('Make me a group admin first.');
    await save(ctx, { [name]: value }, `${name} ${value ? 'on' : 'off'}.`);
  },
});

const listCommand = (name, field, desc, clean) => sec({
  name, usage: 'add <item>|del <item>|list', desc,
  run: async (ctx) => {
    const sub = ctx.args[0]?.toLowerCase();
    if (sub === 'list') {
      await ctx.reply(ctx.settings[field].join(', ') || 'List is empty.');
      return;
    }
    const item = clean(ctx.args.slice(1).join(' '));
    if (!['add', 'del'].includes(sub) || !item) throw new UserError(`Usage: .${name} add|del <item>`);
    if (sub === 'add' && ctx.settings[field].length >= 200) throw new UserError('List is full.');
    await save(ctx, sub === 'add' ? { $addToSet: { [field]: item } } : { $pull: { [field]: item } }, 'List updated.');
  },
});

const numberArg = (value, min, max) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new UserError(`Give a whole number from ${min} to ${max}.`);
  return n;
};

export default [
  cmd({
    name: 'ban', botAdmin: true, usage: '@user [reason]', desc: 'Remove and block from rejoining',
    run: async (ctx) => {
      const target = await ctx.target();
      await banUser(ctx, target, ctx.reason(), ctx.sender.key);
      await ctx.reply(`🚫 ${tag(target.jid)} banned.`, { mentions: [target.jid] });
    },
  }),
  cmd({
    name: 'unban', usage: '@user|number', desc: 'Lift a ban',
    run: async (ctx) => {
      const target = await ctx.target({ guard: false });
      const { deletedCount } = await BannedUser.deleteMany({ groupId: ctx.chat, $or: [{ userId: { $in: target.ids } }, { aliases: { $in: target.ids } }] });
      if (!deletedCount) throw new UserError('That person is not banned.');
      await audit('member.unbanned', { groupId: ctx.chat, actor: ctx.sender.key, target: target.key });
      await ctx.reply('✅ Ban lifted.');
    },
  }),
  cmd({
    name: 'delete', aliases: ['del'], role: ROLE.moderator, botAdmin: true, desc: 'Delete the replied-to message',
    run: async (ctx) => {
      if (!ctx.quotedKey) throw new UserError('Reply to the message you want deleted.');
      const { botIds } = await import('../../services/groups.js');
      const fromMe = botIds(ctx.sock).includes(ctx.quotedKey.participant);
      await ctx.sock.sendMessage(ctx.chat, { delete: { ...ctx.quotedKey, fromMe } });
      await audit('message.deleted', { groupId: ctx.chat, actor: ctx.sender.key });
    },
  }),
  cmd({
    name: 'purge', botAdmin: true, usage: '<1-50> [@user]', desc: 'Delete recent messages seen since the bot started',
    run: async (ctx) => {
      const count = numberArg(ctx.args[0], 1, 50);
      const target = await ctx.target({ guard: false, required: false });
      const picked = recent(ctx.chat)
        .filter((m) => m.key.id !== ctx.msg.key.id && (!target || target.ids.includes(m.sender)))
        .slice(-count);
      const done = new Set();
      for (const item of picked) {
        await ctx.sock.sendMessage(ctx.chat, { delete: item.key });
        done.add(item.key.id);
        await new Promise((r) => setTimeout(r, 300)); // avoid WhatsApp rate limits
      }
      forget(ctx.chat, done);
      await audit('message.purged', { groupId: ctx.chat, actor: ctx.sender.key, detail: done.size });
      await ctx.reply(`🧹 Deleted ${done.size} message(s).`);
    },
  }),
  cmd({
    name: 'slowmode', botAdmin: true, usage: '<seconds|off>', desc: 'Delete messages sent too quickly (bot-enforced)',
    run: async (ctx) => {
      const seconds = ctx.args[0]?.toLowerCase() === 'off' ? 0 : numberArg(ctx.args[0], 0, 3600);
      await save(ctx, { slowmode: seconds }, seconds ? `Slow mode: one message every ${seconds}s.` : 'Slow mode off.');
    },
  }),
  toggle('antilink', 'Delete links and warn'),
  toggle('antispam', 'Delete the third identical message and warn'),
  toggle('antiflood', 'Act on rapid-fire messages'),
  toggle('antibadword', 'Delete blocked words and warn'),
  toggle('antibot', 'Alert admins about links posted right after joining'),
  toggle('aispam', 'AI flags likely scams (needs OpenAI key)'),
  listCommand('allowlink', 'allowedDomains', 'Domains anti-link allows', (v) => v.toLowerCase().replace(/^https?:\/\/(www\.)?|\/.*$/g, '')),
  listCommand('badword', 'badWords', 'Blocked word list', (v) => v.trim().normalize('NFC').toLowerCase()),
  sec({
    name: 'setflood', usage: '<messages> <seconds> [warn|mute|kick|delete]', desc: 'Configure anti-flood',
    run: async (ctx) => {
      const action = (ctx.args[2] || ctx.settings.floodAction).toLowerCase();
      if (!['warn', 'mute', 'kick', 'delete'].includes(action)) throw new UserError('Action: warn, mute, kick or delete.');
      await save(ctx, { floodMax: numberArg(ctx.args[0], 2, 50), floodWindow: numberArg(ctx.args[1], 2, 120), floodAction: action }, 'Anti-flood updated.');
    },
  }),
  sec({
    name: 'setwarn', usage: '<max> [kick|ban|mute|none] [expiry days]', desc: 'Configure the warning system', example: '.setwarn 3 kick 30',
    run: async (ctx) => {
      const action = (ctx.args[1] || ctx.settings.warnAction).toLowerCase();
      if (!['kick', 'ban', 'mute', 'none'].includes(action)) throw new UserError('Action: kick, ban, mute or none.');
      const update = { maxWarnings: numberArg(ctx.args[0], 1, 20), warnAction: action };
      if (ctx.args[2] !== undefined) update.warnExpiryDays = numberArg(ctx.args[2], 0, 365);
      await save(ctx, update, 'Warning settings updated.');
    },
  }),
  sec({
    name: 'logs', desc: 'Last 15 moderation events',
    run: async (ctx) => {
      const { ModLog } = await import('../../database/models.js');
      const { formatDate } = await import('../../utils/time.js');
      const rows = await ModLog.find({ groupId: ctx.chat, event: { $ne: 'command' } }).sort({ createdAt: -1 }).limit(15).lean();
      await ctx.reply(rows.map((r) => `${formatDate(r.createdAt)} ${r.event}${r.target ? ` ${tag(r.target)}` : ''}`).join('\n') || 'No events yet.');
    },
  }),
];
