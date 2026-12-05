import { idsOf, normalize, isPn, pnJid } from '../utils/jid.js';
import { config } from '../../config.js';

const cache = new Map();
const TTL = 5 * 60_000;

export const invalidate = (groupId) => cache.delete(groupId);
export const cachedMetadata = (groupId) => cache.get(groupId)?.meta;

export async function getMetadata(sock, groupId, { fresh = false } = {}) {
  const hit = cache.get(groupId);
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.meta;
  const meta = await sock.groupMetadata(groupId);
  cache.set(groupId, { meta, at: Date.now() });
  return meta;
}

export function findParticipant(meta, ids) {
  const wanted = new Set(ids.map(normalize).filter(Boolean));
  return meta?.participants?.find((p) => idsOf(p).some((id) => wanted.has(id)));
}

/** Expand a set of addresses with everything the group and Baileys know about that person. */
export async function resolveIdentity(sock, ids, meta) {
  const all = new Set(ids.map(normalize).filter(Boolean));
  const participant = meta ? findParticipant(meta, [...all]) : null;
  for (const id of idsOf(participant)) all.add(id);
  for (const id of [...all]) {
    if (id.endsWith('@lid')) {
      const pn = await sock.signalRepository?.lidMapping?.getPNForLID(id).catch(() => null);
      if (pn) all.add(normalize(pn));
    }
  }
  const list = [...all];
  return {
    ids: list,
    // Stable database key: phone-number address when known, else LID.
    key: list.find(isPn) || list[0] || '',
    // Address the group itself uses, needed for group actions and mentions.
    jid: participant?.id ? normalize(participant.id) : list[0] || '',
    participant,
  };
}

export const isOwnerIds = (ids) => config.owners.some((n) => ids.includes(pnJid(n)));
export const botIds = (sock) => [sock.user?.id, sock.user?.lid, sock.user?.phoneNumber].filter(Boolean).map(normalize);
