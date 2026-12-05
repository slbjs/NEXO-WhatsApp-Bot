import { config } from '../../config.js';
import { commandMap } from '../commands/index.js';
import { ROLE, ROLE_LABEL, botIsAdmin } from '../services/permissions.js';
import { audit } from '../database/repo.js';
import { RateWindow } from '../utils/ratelimit.js';
import { UserError } from '../utils/text.js';
import { logger } from '../utils/logger.js';
import { getMetadata, invalidate } from '../services/groups.js';

const limiter = new RateWindow(15_000);

export function parseCommand(text, prefix = config.prefix) {
  const trimmed = (text || '').trimStart();
  if (!trimmed.startsWith(prefix)) return null;
  const body = trimmed.slice(prefix.length);
  const match = /^([a-z][a-z0-9]*)(?:\s+([\s\S]*))?$/i.exec(body.trim());
  if (!match || body.startsWith(' ')) return null;
  const argText = (match[2] || '').trim();
  return { name: match[1].toLowerCase(), argText, args: argText ? argText.split(/\s+/) : [] };
}

export const resetLimits = () => limiter.map.clear();

export async function runCommand(ctx, parsed) {
  const command = commandMap.get(parsed.name);
  if (!command) return false;
  Object.assign(ctx, { command: parsed.name, args: parsed.args, argText: parsed.argText });

  if (ctx.role < ROLE.owner && limiter.hit(ctx.sender.key) > 6) return true;

  try {
    if ((command.group || command.botAdmin) && !ctx.isGroup) throw new UserError('This command works only in groups.');
    if (ctx.role < (command.role ?? ROLE.member)) {
      await audit('command.denied', { groupId: ctx.chat, actor: ctx.sender.key, detail: parsed.name });
      throw new UserError(`Permission denied. Requires: ${ROLE_LABEL[command.role]}.`);
    }
    if (command.botAdmin) {
      // Fetch fresh so a recent promotion or demotion is respected.
      ctx.meta = await getMetadata(ctx.sock, ctx.chat, { fresh: true });
      if (!(await botIsAdmin(ctx.sock, ctx.meta))) throw new UserError('Make me a group admin first.');
    }
    await audit('command', { groupId: ctx.isGroup ? ctx.chat : '', actor: ctx.sender.key, detail: parsed.name });
    await command.run(ctx);
    if (command.botAdmin) invalidate(ctx.chat);
  } catch (error) {
    if (!(error instanceof UserError)) logger.error({ err: error, command: parsed.name }, 'Command failed');
    await ctx.reply(`❌ ${error instanceof UserError ? error.message : 'Something went wrong. Please try again.'}`)
      .catch((e) => logger.error({ err: e }, 'Could not send error reply'));
  }
  return true;
}
