import { jidNormalizedUser } from 'baileys';

export const normalize = (jid) => (jid ? jidNormalizedUser(jid) : '');
export const isGroup = (jid) => !!jid && jid.endsWith('@g.us');
export const isPn = (jid) => !!jid && jid.endsWith('@s.whatsapp.net');
export const digits = (jid) => (jid || '').split('@')[0].split(':')[0];
export const tag = (jid) => `@${digits(jid)}`;
export const pnJid = (number) => `${String(number).replace(/\D/g, '')}@s.whatsapp.net`;

/** Every address a participant is known by (LID and/or phone number). */
export function idsOf(p) {
  if (!p) return [];
  if (typeof p === 'string') return [normalize(p)];
  return [...new Set([p.id, p.lid, p.phoneNumber].filter(Boolean).map(normalize))];
}
