import { ROLE } from '../../services/permissions.js';
import { Activity } from '../../database/models.js';
import { levelFor, audit } from '../../database/repo.js';
import { createBackup, restoreBackup } from '../../database/backup.js';
import { config } from '../../../config.js';
import { tag, pnJid } from '../../utils/jid.js';
import { UserError } from '../../utils/text.js';
import { formatDate } from '../../utils/time.js';

const cmd = (def) => ({ category: 'Utilities', group: true, ...def });
const mine = (ctx) => Activity.findOne({ groupId: ctx.chat, userId: ctx.sender.key }).lean();

async function board(ctx, title, sort, filter, line) {
  const rows = await Activity.find({ groupId: ctx.chat, ...filter }).sort(sort).limit(10).lean();
  await ctx.reply(`*${title}*\n${rows.map((r, i) => `${i + 1}. ${tag(r.userId)}: ${line(r)}`).join('\n') || 'No data yet.'}`,
    { mentions: rows.map((r) => r.userId) });
}

export default [
  cmd({
    name: 'level', desc: 'Your level and XP',
    run: async (ctx) => {
      const row = await mine(ctx);
      const level = levelFor(row?.xp);
      await ctx.reply(`🏅 Level ${level}, ${row?.xp || 0} XP. Next level at ${50 * (level + 1) ** 2} XP.`);
    },
  }),
  cmd({ name: 'leaderboard', desc: 'Top 10 by XP', run: (ctx) => board(ctx, 'Leaderboard', { xp: -1 }, {}, (r) => `level ${levelFor(r.xp)} (${r.xp} XP)`) }),
  cmd({
    name: 'topactive', desc: 'Most messages among members active in the last 7 days',
    run: (ctx) => board(ctx, 'Active this week (all-time message counts)', { messageCount: -1 },
      { lastActive: { $gte: new Date(Date.now() - 7 * 86_400_000) } }, (r) => `${r.messageCount} messages`),
  }),
  cmd({
    name: 'activity', desc: 'Your activity here',
    run: async (ctx) => {
      const row = await mine(ctx);
      await ctx.reply(`📊 Messages: ${row?.messageCount || 0}\nLast active: ${row?.lastActive ? formatDate(row.lastActive) : 'never'}`);
    },
  }),
  cmd({
    name: 'backup', group: false, role: ROLE.owner, category: 'Admin Commands', desc: 'Send a database backup to the owner privately',
    run: async (ctx) => {
      // Never post a backup into a group: it contains member data.
      const to = ctx.isGroup ? (config.owners[0] ? pnJid(config.owners[0]) : ctx.sender.key) : ctx.chat;
      const document = await createBackup();
      await ctx.sock.sendMessage(to, { document, mimetype: 'application/gzip', fileName: `nexo-backup-${new Date().toISOString().slice(0, 10)}.json.gz` });
      await audit('backup.created', { actor: ctx.sender.key });
      if (to !== ctx.chat) await ctx.reply('✅ Backup sent privately to the owner.');
    },
  }),
  cmd({
    name: 'restore', group: false, role: ROLE.owner, category: 'Admin Commands', usage: 'confirm', desc: 'Restore a backup (private chat, reply to the file)',
    run: async (ctx) => {
      if (ctx.isGroup) throw new UserError('Use this in a private chat with the bot.');
      if (ctx.args[0] !== 'confirm') throw new UserError('Reply to the backup file with: .restore confirm');
      const media = await ctx.media(['documentMessage'], 50 * 1048576);
      if (!media) throw new UserError('Reply to the backup file with: .restore confirm');
      const { restored, skipped } = await restoreBackup(media.buffer);
      await audit('backup.restored', { actor: ctx.sender.key });
      await ctx.reply(`✅ Restored ${restored} documents${skipped ? `, skipped ${skipped}` : ''}.`);
    },
  }),
];
