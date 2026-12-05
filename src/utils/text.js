export class UserError extends Error {}

const UNITS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export function parseDuration(input) {
  const match = /^(\d{1,5})([smhd])$/i.exec(input || '');
  if (!match) return null;
  const ms = Number(match[1]) * UNITS[match[2].toLowerCase()];
  return ms > 0 && ms <= 366 * UNITS.d ? ms : null;
}

export const clamp = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (whole, key) => (key in values ? String(values[key]) : whole));
}

export function formatBytes(bytes) {
  if (!bytes) return 'unknown';
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

export function formatSeconds(total) {
  if (!total && total !== 0) return 'unknown';
  const s = Math.round(total);
  const parts = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  if (!parts[0]) parts.shift();
  return parts.map((p, i) => (i ? String(p).padStart(2, '0') : p)).join(':');
}
