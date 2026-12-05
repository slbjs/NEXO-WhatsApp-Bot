import { config } from '../../config.js';

export function formatDate(date, withTime = true) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timezone,
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' } : {}),
  }).format(date);
}

function offsetMs(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(date).map((p) => [p.type, Number(p.value)]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Next occurrence of HH:MM in the configured timezone. */
export function nextClockTime(hhmm, now = new Date(), timeZone = config.timezone) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(hhmm || '');
  if (!match) return null;
  const offset = offsetMs(now, timeZone);
  const local = new Date(now.getTime() + offset);
  local.setUTCHours(Number(match[1]), Number(match[2]), 0, 0);
  let result = new Date(local.getTime() - offset);
  if (result <= now) result = new Date(result.getTime() + 86_400_000);
  return result;
}
