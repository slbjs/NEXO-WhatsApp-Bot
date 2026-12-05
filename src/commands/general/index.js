import os from 'node:os';
import mongoose from 'mongoose';
import { config } from '../../../config.js';
import { ROLE, ROLE_LABEL } from '../../services/permissions.js';
import { getMetadata } from '../../services/groups.js';
import { aiEnabled } from '../../services/ai.js';
import { formatDate } from '../../utils/time.js';
import { formatSeconds, UserError } from '../../utils/text.js';
import { tag, pnJid } from '../../utils/jid.js';

const CATEGORIES = ['General', 'Member Management', 'Group Management', 'Moderation', 'Security',
  'Automation', 'Media Downloader', 'AI Assistant', 'Utilities', 'Admin Commands'];

async function help(ctx) {
  const { commands, commandMap } = await import('../index.js');
  const p = config.prefix;
  const query = ctx.argText.toLowerCase().replace(p, '');
  const one = commandMap.get(query);
  if (one) {
    await ctx.reply([
      `*${p}${one.name}*`, one.desc, `Usage: ${p}${one.name} ${one.usage || ''}`.trim(),
      one.example ? `Example: ${one.example}` : '',
      one.aliases?.length ? `Aliases: ${one.aliases.map((a) => p + a).join(', ')}` : '',
      `Permission: ${ROLE_LABEL[one.role ?? 0]}`,
    ].filter(Boolean).join('\n'));
    return;
  }
  const marks = ['', ' 🛡️', ' ⭐', ' 👑'];
  const category = query && CATEGORIES.find((c) => c.toLowerCase().startsWith(query));
  if (category) {
    const lines = commands.filter((c) => c.category === category)
      .map((c) => `${p}${c.name} ${c.usage || ''}`.trim() + `${marks[c.role ?? 0]}\n   ${c.desc}`);
    await ctx.reply(`*${category}*\n\n${lines.join('\n')}`);
    return;
  }
  const body = CATEGORIES.map((name) => {
    const list = commands.filter((c) => c.category === name);
    return list.length ? `*${name}*\n${list.map((c) => `${p}${c.name}${marks[c.role ?? 0]}`).join('  ')}` : '';
  }).filter(Boolean);
  await ctx.reply(`*${config.botName} Menu*\n🛡️ moderator  ⭐ admin  👑 owner\n\n${body.join('\n\n')}\n\nDetails: ${p}help <command or category>`);
}

const general = (def) => ({ category: 'General', ...def });

export default [
  general({ name: 'help', aliases: ['menu'], usage: '[command|category]', desc: 'Show commands and how to use them', example: '.help warn', run: help }),
  general({
    name: 'ping', desc: 'Check response time',
    run: async (ctx) => {
      const start = Date.now();
      await ctx.reply('Pong!');
      await ctx.reply(`⏱️ ${Date.now() - start} ms`);
    },
  }),
  general({ name: 'alive', desc: 'Check the bot is running', run: (ctx) => ctx.reply(`✅ ${config.botName} is alive. Uptime ${formatSeconds(process.uptime())}.`) }),
  general({ name: 'info', desc: 'About this bot', run: (ctx) => ctx.reply(`*${config.botName}* v${config.version}\nGroup management, moderation, downloads and AI.\nPrefix: ${config.prefix}\nTimezone: ${config.timezone}`) }),
  general({
    name: 'botinfo', desc: 'Runtime status',
    run: (ctx) => ctx.reply([
      `*${config.botName} status*`,
      `Uptime: ${formatSeconds(process.uptime())}`,
      `Memory: ${(process.memoryUsage().rss / 1048576).toFixed(0)} MB`,
      `Node: ${process.version} on ${os.platform()}`,
      `Database: ${mongoose.connection.readyState === 1 ? 'connected' : 'disconnected'}`,
      `AI: ${aiEnabled() ? 'configured' : 'not configured'}`,
    ].join('\n')),
  }),
  general({ name: 'rules', group: true, desc: 'Show group rules', run: (ctx) => ctx.reply(ctx.settings.rules ? `*Group rules*\n${ctx.settings.rules}` : 'No rules set. An admin can use .setrules <text>.') }),
  general({
    name: 'admins', group: true, desc: 'List group admins',
    run: async (ctx) => {
      const admins = ctx.meta.participants.filter((p) => p.admin).map((p) => p.id);
      await ctx.reply(`*Admins*\n${admins.map(tag).join('\n')}`, { mentions: admins });
    },
  }),
  general({
    name: 'groupinfo', group: true, desc: 'Show group details',
    run: async (ctx) => {
      const meta = await getMetadata(ctx.sock, ctx.chat, { fresh: true });
      await ctx.reply([
        `*${meta.subject}*`, meta.desc || '(no description)',
        `Members: ${meta.participants.length}`,
        `Admins: ${meta.participants.filter((p) => p.admin).length}`,
        meta.creation ? `Created: ${formatDate(new Date(meta.creation * 1000), false)}` : '',
        `Who can send: ${meta.announce ? 'admins only' : 'everyone'}`,
        `Who can edit info: ${meta.restrict ? 'admins only' : 'everyone'}`,
      ].filter(Boolean).join('\n'));
    },
  }),
  general({
    name: 'owner', desc: 'Show the bot owner',
    run: async (ctx) => {
      if (!config.owners.length) throw new UserError('No owner number is configured.');
      const jids = config.owners.map(pnJid);
      await ctx.reply(`👑 Owner: ${jids.map(tag).join(', ')}`, { mentions: jids });
    },
  }),
  general({ name: 'setrules', role: ROLE.admin, group: true, category: 'Admin Commands', usage: '<text|off>', desc: 'Set group rules',
    run: async (ctx) => {
      const { updateGroup } = await import('../../database/repo.js');
      if (!ctx.argText) throw new UserError('Give the rules text, or "off" to clear.');
      await updateGroup(ctx.chat, { rules: ctx.argText.toLowerCase() === 'off' ? '' : ctx.argText.slice(0, 2000) });
      await ctx.reply('✅ Rules updated.');
    },
  }),
];
