import { ROLE } from '../../services/permissions.js';
import { WelcomeSetting, GoodbyeSetting, ScheduledMessage } from '../../database/models.js';
import { updateGroup, audit } from '../../database/repo.js';
import { DEFAULT_WELCOME, DEFAULT_GOODBYE } from '../../events/participants.js';
import { UserError, parseDuration, clamp } from '../../utils/text.js';
import { formatDate, nextClockTime } from '../../utils/time.js';

const cmd = (def) => ({ category: 'Automation', ...def });
const onOff = (value) => {
  const v = (value || '').toLowerCase();
  if (v !== 'on' && v !== 'off') throw new UserError('Use "on" or "off".');
  return v === 'on';
};

function greeting(name, Model, fallback) {
  return [
    cmd({
      name, role: ROLE.admin, group: true, usage: name === 'welcome' ? 'on|off|image on|off|rules on|off' : 'on|off', desc: `Turn ${name} messages on or off`,
      run: async (ctx) => {
        const sub = ctx.args[0]?.toLowerCase();
        const field = name === 'welcome' && (sub === 'image' ? 'image' : sub === 'rules' ? 'sendRules' : null);
        const value = onOff(field ? ctx.args[1] : sub);
        await Model.updateOne({ groupId: ctx.chat }, { $set: { [field || 'enabled']: value } }, { upsert: true });
        await ctx.reply(`✅ ${name} ${field ? `${sub} ` : ''}${value ? 'on' : 'off'}.`);
      },
    }),
    cmd({
      name: `set${name}`, role: ROLE.admin, group: true, usage: '<text|default>', desc: `Set the ${name} message. Placeholders: {user} {group} {count}`,
      example: `.set${name} Hello {user}!`,
      run: async (ctx) => {
        if (!ctx.argText) throw new UserError(`Current default:\n${fallback}`);
        const message = ctx.argText.toLowerCase() === 'default' ? '' : ctx.argText.slice(0, 1500);
        await Model.updateOne({ groupId: ctx.chat }, { $set: { message } }, { upsert: true });
        await ctx.reply(`✅ ${name} message saved.`);
      },
    }),
  ];
}

async function manage(ctx, kind) {
  const [sub, id] = ctx.args;
  const own = kind === 'reminder' ? { createdBy: ctx.sender.key } : {};
  const filter = { chatId: ctx.chat, kind, ...own };
  const jobs = await ScheduledMessage.find(filter).sort({ dueAt: 1 }).lean();
  if (sub === 'list') {
    await ctx.reply(jobs.length ? jobs.map((j, i) => `${i + 1}. ${formatDate(j.dueAt)}${j.daily ? ' (daily)' : ''}: ${clamp(j.text, 60)}`).join('\n') : 'Nothing scheduled.');
    return true;
  }
  if (sub === 'cancel') {
    const job = jobs[Number(id) - 1];
    if (!job) throw new UserError('Give the number shown by "list".');
    await ScheduledMessage.deleteOne({ _id: job._id });
    await ctx.reply('✅ Cancelled.');
    return true;
  }
  return false;
}

/** Everything after the first n whitespace-separated words, keeping line breaks. */
const after = (text, n) => text.replace(new RegExp(`^(?:\\S+\\s+){${n}}`), '').trim();

export default [
  ...greeting('welcome', WelcomeSetting, DEFAULT_WELCOME),
  ...greeting('goodbye', GoodbyeSetting, DEFAULT_GOODBYE),
  cmd({
    name: 'schedule', role: ROLE.admin, usage: '<HH:MM|10m> <text> | daily <HH:MM> <text> | list | cancel <n>',
    desc: 'Schedule a message', example: '.schedule daily 08:00 Good morning',
    run: async (ctx) => {
      if (await manage(ctx, 'schedule')) return;
      const daily = ctx.args[0]?.toLowerCase() === 'daily';
      const when = ctx.args[daily ? 1 : 0];
      const text = ctx.args.length > (daily ? 2 : 1) ? after(ctx.argText, daily ? 2 : 1) : '';
      const delay = !daily && parseDuration(when);
      const dueAt = delay ? new Date(Date.now() + delay) : nextClockTime(when);
      if (!dueAt || !text) throw new UserError('Usage: .schedule 18:30 text, or .schedule daily 08:00 text');
      if ((await ScheduledMessage.countDocuments({ chatId: ctx.chat })) >= 50) throw new UserError('This chat already has 50 scheduled items.');
      await ScheduledMessage.create({ chatId: ctx.chat, createdBy: ctx.sender.key, text: text.slice(0, 2000), dueAt, daily });
      await audit('schedule.created', { groupId: ctx.chat, actor: ctx.sender.key });
      await ctx.reply(`✅ Scheduled for ${formatDate(dueAt)}${daily ? ', then daily' : ''}.`);
    },
  }),
  cmd({
    name: 'reminder', aliases: ['remind'], usage: '<10m|2h|1d|HH:MM> <text> | list | cancel <n>', desc: 'Remind yourself', example: '.reminder 30m check oven',
    run: async (ctx) => {
      if (await manage(ctx, 'reminder')) return;
      const [when] = ctx.args;
      const delay = parseDuration(when);
      const dueAt = delay ? new Date(Date.now() + delay) : nextClockTime(when);
      if (!dueAt || ctx.args.length < 2) throw new UserError('Usage: .reminder 30m text');
      if ((await ScheduledMessage.countDocuments({ createdBy: ctx.sender.key, kind: 'reminder' })) >= 10) throw new UserError('You already have 10 reminders.');
      await ScheduledMessage.create({ chatId: ctx.chat, createdBy: ctx.sender.key, mention: ctx.sender.jid, kind: 'reminder', text: after(ctx.argText, 1).slice(0, 500), dueAt });
      await ctx.reply(`✅ I will remind you at ${formatDate(dueAt)}.`);
    },
  }),
  cmd({
    name: 'autoreply', role: ROLE.admin, group: true, usage: 'on|off|add <trigger> | <reply>|del <trigger>|list', desc: 'Keyword auto replies',
    example: '.autoreply add price | Check the pinned message',
    run: async (ctx) => {
      const sub = ctx.args[0]?.toLowerCase();
      if (sub === 'list') {
        await ctx.reply(ctx.settings.replies.map((r) => `• ${r.trigger} → ${clamp(r.response, 60)}`).join('\n') || 'No auto replies.');
        return;
      }
      if (sub === 'add') {
        const [trigger, ...rest] = after(`${ctx.argText} `, 1).split('|');
        const key = (trigger || '').trim().toLowerCase();
        const response = rest.join('|').trim();
        if (!key || !response || key.startsWith('.')) throw new UserError('Usage: .autoreply add trigger | reply');
        if (ctx.settings.replies.length >= 50) throw new UserError('Limit of 50 auto replies reached.');
        await updateGroup(ctx.chat, { $pull: { replies: { trigger: key } } });
        await updateGroup(ctx.chat, { $push: { replies: { trigger: key.slice(0, 100), response: response.slice(0, 1000) } } });
      } else if (sub === 'del') {
        await updateGroup(ctx.chat, { $pull: { replies: { trigger: ctx.args.slice(1).join(' ').toLowerCase() } } });
      } else await updateGroup(ctx.chat, { autoreply: onOff(sub) });
      await ctx.reply('✅ Auto reply updated.');
    },
  }),
];
