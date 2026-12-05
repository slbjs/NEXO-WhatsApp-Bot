import { spawn } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { config } from '../../config.js';
import { UserError } from '../utils/text.js';
import { logger } from '../utils/logger.js';

export const ERROR_MESSAGES = {
  INVALID_URL: 'Invalid URL.',
  UNSUPPORTED: 'Unsupported website or content (playlists and live streams are not supported).',
  PRIVATE: 'Private video or login required.',
  UNAVAILABLE: 'Video unavailable.',
  DRM: 'This content is DRM protected and will not be downloaded.',
  TOO_LARGE: 'File too large. Try a lower quality.',
  TIMEOUT: 'Download timeout.',
  FFMPEG: 'FFmpeg missing or media processing failed.',
  UPLOAD: 'Upload failed.',
  NETWORK: 'Network error.',
  RATE_LIMIT: 'Rate limit exceeded by the website. Try later.',
  YTDLP_MISSING: 'yt-dlp is not installed on the server.',
  BUSY: 'The download queue is full. Try again shortly.',
  UNKNOWN: 'Download failed.',
};

export class DownloadError extends UserError {
  constructor(code) {
    super(ERROR_MESSAGES[code] || ERROR_MESSAGES.UNKNOWN);
    this.code = code;
  }
}

const blocked = new net.BlockList();
for (const [addr, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(addr, bits, 'ipv4');
for (const [addr, bits] of [['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
  ['2001:db8::', 32], ['2002::', 16]]) blocked.addSubnet(addr, bits, 'ipv6');

// BlockList matches IPv4-mapped IPv6 addresses against the IPv4 rules too.
export const isPublicIp = (ip) => !!net.isIP(ip) && !blocked.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');

export async function validateUrl(input, lookup = dns.lookup) {
  let url;
  try { url = new URL(input); } catch { throw new DownloadError('INVALID_URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 2048
    || (url.port && !['80', '443'].includes(url.port))) throw new DownloadError('INVALID_URL');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (/(^|\.)(localhost|local|internal|lan|home)$/i.test(host)) throw new DownloadError('INVALID_URL');
  let addresses;
  if (net.isIP(host)) addresses = [{ address: host }];
  else {
    try { addresses = await lookup(host, { all: true }); } catch { throw new DownloadError('NETWORK'); }
  }
  if (!addresses.length || !addresses.every((a) => isPublicIp(a.address))) throw new DownloadError('INVALID_URL');
  return url.href;
}

export class Queue {
  constructor(concurrency, maxQueue) {
    Object.assign(this, { concurrency, maxQueue, active: 0, waiting: [], users: new Set(), children: new Set() });
  }

  /** Returns { position, done }. One job per user at a time. */
  add(userId, task) {
    if (this.users.has(userId)) throw new UserError('You already have a download in progress.');
    if (this.waiting.length >= this.maxQueue) throw new DownloadError('BUSY');
    this.users.add(userId);
    const position = this.active < this.concurrency ? 0 : this.waiting.length + 1;
    const done = new Promise((resolve, reject) => this.waiting.push({ userId, task, resolve, reject }));
    this.drain();
    return { position, done };
  }

  drain() {
    while (this.active < this.concurrency && this.waiting.length) {
      const job = this.waiting.shift();
      this.active += 1;
      Promise.resolve().then(job.task).then(job.resolve, job.reject).finally(() => {
        this.active -= 1;
        this.users.delete(job.userId);
        this.drain();
      });
    }
  }

  shutdown() {
    this.waiting.length = 0;
    for (const child of this.children) killTree(child);
  }
}

export const downloadQueue = new Queue(config.download.concurrency, config.download.maxQueue);

function killTree(child) {
  try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
}

async function directorySize(dir) {
  const names = await fs.readdir(dir).catch(() => []);
  const sizes = await Promise.all(names.map((n) => fs.stat(path.join(dir, n)).then((s) => s.size, () => 0)));
  return sizes.reduce((a, b) => a + b, 0);
}

/** Run the Python service. Arguments are passed as an array, never through a shell. */
export function runPython(args, { onEvent = () => {}, outDir = null, timeoutMs = config.download.timeoutMs,
  script = config.download.script } = {}) {
  return new Promise((resolve, reject) => {
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8' }; // no secrets
    const child = spawn(config.download.python, [script, ...args], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    downloadQueue.children.add(child);
    let buffer = '';
    let stderr = '';
    let failure = null;
    const result = {};
    const stop = (code) => { failure = failure || code; killTree(child); };
    const timer = setTimeout(() => stop('TIMEOUT'), timeoutMs);
    // Hard disk cap: video and audio parts together may briefly exceed the final size.
    const watch = outDir && setInterval(async () => {
      if ((await directorySize(outDir)) > config.download.maxSizeMb * 1048576 * 2.5) stop('TOO_LARGE');
    }, 1000);

    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        try {
          const event = JSON.parse(line);
          if (event.type === 'error') failure = failure || event.code;
          else if (event.type === 'info') result.info = event;
          else if (event.type === 'done') result.done = event;
          onEvent(event);
        } catch { /* non-JSON noise */ }
      }
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
    const finish = (fn) => {
      clearTimeout(timer);
      clearInterval(watch);
      downloadQueue.children.delete(child);
      fn();
    };
    child.on('error', (error) => finish(() => { logger.error({ err: error }, 'Cannot start Python'); reject(new DownloadError('UNKNOWN')); }));
    child.on('close', (code) => finish(() => {
      if (!failure && code === 0) return resolve(result);
      logger.warn({ code, failure, stderr }, 'Downloader failed');
      return reject(new DownloadError(failure || 'UNKNOWN'));
    }));
  });
}
