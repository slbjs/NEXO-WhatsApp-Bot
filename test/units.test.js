import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { Queue, validateUrl, runPython } from '../src/services/downloader.js';
import { parseDownloadArgs, deliver } from '../src/commands/downloader/index.js';
import { imageSticker, videoSticker } from '../src/services/sticker.js';
import { nextClockTime } from '../src/utils/time.js';
import { calculate } from '../src/services/calculator.js';
import { extractDomains } from '../src/middleware/security.js';
import { reconnectDelay } from '../src/events/connection.js';

test('URL validation blocks private targets, including via DNS', async () => {
  const lookup = (ip) => async () => [{ address: ip }];
  for (const ip of ['127.0.0.1', '10.1.1.1', '192.168.0.2', '::1', '::ffff:127.0.0.1', 'fd00::1']) {
    await assert.rejects(validateUrl('https://sneaky.example/a', lookup(ip)), /Invalid URL/, ip);
  }
  assert.equal(await validateUrl('https://ok.example/a', lookup('93.184.216.34')), 'https://ok.example/a');
  for (const bad of ['ftp://x.com', 'https://u:p@x.com', 'https://x.com:22/', 'nonsense']) await assert.rejects(validateUrl(bad, lookup('8.8.8.8')));
});

test('download arguments', () => {
  assert.equal(parseDownloadArgs(['https://a.com', '480p'], 'video').quality, '480');
  assert.equal(parseDownloadArgs(['https://a.com', 'opus'], 'audio').format, 'opus');
  assert.throws(() => parseDownloadArgs(['https://a.com', '--exec'], 'video'));
});

test('queue runs two at once, queues the rest, one per user', async () => {
  const queue = new Queue(2, 2);
  let active = 0;
  let peak = 0;
  const job = async () => { peak = Math.max(peak, ++active); await new Promise((r) => setTimeout(r, 30)); active -= 1; };
  const jobs = ['a', 'b', 'c', 'd'].map((u) => queue.add(u, job));
  assert.deepEqual(jobs.map((j) => j.position), [0, 0, 1, 2]);
  assert.throws(() => queue.add('a', job), /already/);
  assert.throws(() => queue.add('e', job), /full/);
  await Promise.all(jobs.map((j) => j.done));
  assert.equal(peak, 2);
});

test('subprocess timeout and error codes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 't-'));
  const script = path.join(dir, 's.py');
  await fs.writeFile(script, 'import time\ntime.sleep(30)\n');
  await assert.rejects(runPython([], { script, timeoutMs: 300 }), /timeout/i);
  await fs.writeFile(script, 'print(\'{"type":"error","code":"PRIVATE"}\')\nraise SystemExit(1)\n');
  await assert.rejects(runPython([], { script }), /Private video/);
  await fs.rm(dir, { recursive: true, force: true });
});

test('delivery picks video, document or audio by size and type', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'd-'));
  const sent = [];
  const ctx = { chat: 'x', msg: {}, sock: { sendMessage: async (_, c) => sent.push(c) }, reply: async () => {} };
  const small = path.join(dir, 's');
  const large = path.join(dir, 'l');
  await fs.writeFile(small, Buffer.alloc(1000));
  await fs.writeFile(large, Buffer.alloc(17 * 1048576));
  await deliver(ctx, 'video', small, { title: 'සිංහල ../../x' }, 'u', {});
  await deliver(ctx, 'video', large, { title: 't' }, 'u', {});
  await deliver(ctx, 'audio', small, { title: 't' }, 'u', { format: 'mp3' });
  assert.ok(sent[0].video && sent[1].document && sent[2].audio);
  await fs.rm(dir, { recursive: true, force: true });
});

test('real yt-dlp + FFmpeg download from a local test server', () => {
  const output = execFileSync('python3', ['test/downloader_check.py'], { encoding: 'utf8', timeout: 120_000 });
  assert.match(output, /ALL OK/);
});

test('stickers from image and video', async () => {
  const png = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#f00' } }).png().toBuffer();
  assert.equal((await sharp(await imageSticker(png)).metadata()).width, 512);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'v-'));
  const clip = path.join(dir, 'c.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=15', '-pix_fmt', 'yuv420p', clip]);
  const webp = await videoSticker(await fs.readFile(clip));
  assert.equal(webp.subarray(8, 12).toString(), 'WEBP');
  assert.ok(webp.length <= 1_000_000);
  await fs.rm(dir, { recursive: true, force: true });
});

test('time, calculator, links, backoff', () => {
  const now = new Date('2026-12-04T02:00:00Z'); // 07:30 in Colombo
  assert.equal(nextClockTime('08:00', now, 'Asia/Colombo').toISOString(), '2026-12-04T02:30:00.000Z');
  assert.equal(nextClockTime('07:00', now, 'Asia/Colombo').toISOString(), '2026-12-05T01:30:00.000Z');
  assert.equal(calculate('-2^2 + 10/4'), -1.5);
  assert.throws(() => calculate('1/0'));
  assert.throws(() => calculate('('.repeat(150)));
  assert.deepEqual(extractDomains('go www.a.com, chat.whatsapp.com/xyz or mail me@b.com'), ['a.com', 'chat.whatsapp.com']);
  assert.equal(reconnectDelay(0), 2000);
  assert.equal(reconnectDelay(20), 60_000);
});
