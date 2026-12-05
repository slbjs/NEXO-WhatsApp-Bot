import general from './general/index.js';
import members from './admin/members.js';
import groupAdmin from './admin/group.js';
import automation from './admin/automation.js';
import moderation from './moderation/index.js';
import utility from './utility/index.js';
import database from './utility/database.js';
import downloader from './downloader/index.js';
import ai from './ai/index.js';

export const commands = [...general, ...members, ...groupAdmin, ...moderation, ...automation,
  ...downloader, ...ai, ...utility, ...database];

export const commandMap = new Map();
for (const command of commands) {
  for (const name of [command.name, ...(command.aliases || [])]) {
    if (commandMap.has(name)) throw new Error(`Duplicate command name: ${name}`);
    commandMap.set(name, command);
  }
}
