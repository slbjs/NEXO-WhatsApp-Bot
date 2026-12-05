import { ScheduledMessage } from '../database/models.js';
import { logger } from '../utils/logger.js';
import { tag } from '../utils/jid.js';

let handle = null;
let running = false;

export async function runDue(sock, now = new Date()) {
  const due = await ScheduledMessage.find({ dueAt: { $lte: now } }).sort({ dueAt: 1 }).limit(20).lean();
  for (const job of due) {
    try {
      const text = job.kind === 'reminder' ? `⏰ Reminder ${tag(job.mention)}: ${job.text}` : job.text;
      await sock.sendMessage(job.chatId, { text, mentions: job.mention ? [job.mention] : [] });
      if (job.daily) {
        let next = job.dueAt.getTime();
        while (next <= now.getTime()) next += 86_400_000; // skip missed days
        await ScheduledMessage.updateOne({ _id: job._id }, { $set: { dueAt: new Date(next), attempts: 0 } });
      } else await ScheduledMessage.deleteOne({ _id: job._id });
    } catch (error) {
      logger.warn({ err: error }, 'Scheduled message failed');
      if (job.attempts >= 4) await ScheduledMessage.deleteOne({ _id: job._id });
      else await ScheduledMessage.updateOne({ _id: job._id }, { $inc: { attempts: 1 }, $set: { dueAt: new Date(now.getTime() + 60_000) } });
    }
  }
  return due.length;
}

export function startScheduler(getSocket) {
  handle = setInterval(async () => {
    const sock = getSocket();
    if (!sock || running) return;
    running = true;
    try { await runDue(sock); } catch (error) { logger.error({ err: error }, 'Scheduler error'); }
    running = false;
  }, 10_000);
}

export const stopScheduler = () => clearInterval(handle);
