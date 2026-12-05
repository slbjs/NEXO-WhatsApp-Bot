import { aiEnabled, chat } from './ai.js';
import { botIds } from './groups.js';
import { normalize } from '../utils/jid.js';
import { RateWindow } from '../utils/ratelimit.js';
import { UserError } from '../utils/text.js';

const replyLimit = new RateWindow(30_000);

/** Keyword auto-replies, then AI when the bot is mentioned, replied to, or messaged privately. */
export async function autoRespond(ctx) {
  const text = ctx.text.trim();
  if (!text) return;
  if (ctx.settings?.autoreply) {
    const lower = text.toLowerCase();
    const rule = ctx.settings.replies.find((r) => lower === r.trigger || ` ${lower} `.includes(` ${r.trigger} `));
    if (rule && replyLimit.hit(`${ctx.chat}|${rule.trigger}`) === 1) {
      await ctx.reply(rule.response);
      return;
    }
  }
  if (!aiEnabled() || ctx.settings?.ai === false) return;
  const mine = botIds(ctx.sock);
  const addressed = !ctx.isGroup
    || ctx.info.mentionedJid?.some((j) => mine.includes(normalize(j)))
    || (ctx.quoted && mine.includes(normalize(ctx.info.participant)));
  if (!addressed) return;
  const question = text.replace(/@\d+/g, '').trim();
  if (!question) return;
  try {
    await ctx.reply(await chat(ctx.chat, ctx.sender.key, question));
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    await ctx.reply(`❌ ${error.message}`);
  }
}
