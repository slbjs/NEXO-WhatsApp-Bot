import { botIds, isOwnerIds, resolveIdentity } from './groups.js';
import { UserError } from '../utils/text.js';

export const ROLE = { member: 0, moderator: 1, admin: 2, owner: 3 };
export const ROLE_LABEL = ['Everyone', 'Moderator', 'Admin', 'Owner'];

export function roleOf(identity, groupDoc) {
  if (identity.fromMe || isOwnerIds(identity.ids)) return ROLE.owner;
  if (identity.participant?.admin) return ROLE.admin;
  if (groupDoc?.moderators?.some((id) => identity.ids.includes(id))) return ROLE.moderator;
  return ROLE.member;
}

export const isBot = (sock, identity) => botIds(sock).some((id) => identity.ids.includes(id));

/** Owner and bot are untouchable; nobody below owner may act on an equal or higher role. */
export function assertCanTarget(sock, actorRole, target, groupDoc) {
  if (isBot(sock, target)) throw new UserError('I cannot do that to myself.');
  const targetRole = roleOf(target, groupDoc);
  if (targetRole === ROLE.owner) throw new UserError('The bot owner is protected.');
  if (actorRole !== ROLE.owner && targetRole >= actorRole) {
    throw new UserError('You cannot act on someone with an equal or higher role.');
  }
}

export async function botIsAdmin(sock, meta) {
  const me = await resolveIdentity(sock, botIds(sock), meta);
  return !!me.participant?.admin;
}
