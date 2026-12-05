import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../../../config.js';
import { downloadQueue, runPython, validateUrl, DownloadError } from '../../services/downloader.js';
import { DownloadHistory } from '../../database/models.js';
import { audit } from '../../database/repo.js';
import { UserError, formatBytes, formatSeconds } from '../../utils/text.js';
import { logger } from '../../utils/logger.js';

const QUALITIES = ['144', '240', '360', '480', '720', '1080', '1440', '2160'];
const AUDIO = { mp3: 'audio/mpeg', m4a: 'audio/mp4', opus: 'audio/ogg; codecs=opus', wav: 'audio/wav' };
const cmd = (def) => ({ category: 'Media Downloader', usage: '<url>', ...def });

export function parseDownloadArgs(args, type) {
  const url = args.find((a) => /^https?:\/\//i.test(a));
  if (!url) throw new UserError('Give a full link starting with https://');
  const options = args.filter((a) => a !== url).map((a) => a.toLowerCase().replace(/p$/, ''));
  const quality = options.find((o) => QUALITIES.includes(o)) || '720';
  const format = options.find((o) => o in AUDIO) || 'mp3';
  const bad = options.find((o) => (type === 'video' ? !QUALITIES.includes(o) : !(o in AUDIO)));
  if (bad) throw new UserError(type === 'video' ? `Qualities: ${QUALITIES.map((q) => `${q}p`).join(', ')}` : `Formats: ${Object.keys(AUDIO).join(', ')}`);
  return { url, quality, format };
}

async function thumbnail(url) {
  try {
    const safe = await validateUrl(url);
    const response = await fetch(safe, { redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) return null;
    if (Number(response.headers.get('content-length') || 0) > 5 * 1048576) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    const { default: sharp } = await import('sharp');
    return await sharp(buffer).resize(720, 720, { fit: 'inside', withoutEnlargement: true }).jpeg().toBuffer();
  } catch {
    return null;
  }
}

const describe = (info) => [
  `*${info.title}*`,
  info.uploader ? `By: ${info.uploader}` : '',
  `Duration: ${formatSeconds(info.duration)}`,
  `Estimated size: ${formatBytes(info.size)}`,
].filter(Boolean).join('\n');

export async function deliver(ctx, type, file, info, url, options) {
  const { size } = await fs.stat(file);
  if (size > config.download.maxSizeMb * 1048576) throw new DownloadError('TOO_LARGE');
  const safeName = info.title.replace(/[^\p{L}\p{M}\p{N} _.-]/gu, '').trim().slice(0, 80) || 'media';
  const caption = `*${info.title}*\n${url}`;
  const source = { url: file }; // Baileys streams from disk
  const large = size > config.download.sendAsDocumentAboveMb * 1048576;
  let content;
  if (type === 'video') {
    content = large
      ? { document: source, mimetype: 'video/mp4', fileName: `${safeName}.mp4`, caption }
      : { video: source, mimetype: 'video/mp4', caption };
  } else if (large || options.format === 'wav') {
    content = { document: source, mimetype: AUDIO[options.format], fileName: `${safeName}.${options.format}`, caption };
  } else content = { audio: source, mimetype: AUDIO[options.format] };
  try {
    await ctx.sock.sendMessage(ctx.chat, content, { quoted: ctx.msg });
  } catch (error) {
    logger.warn({ err: error }, 'Upload failed');
    throw new DownloadError('UPLOAD');
  }
  await ctx.reply(content.audio ? `✅ Done (${formatBytes(size)})\n${caption}` : `✅ Done (${formatBytes(size)})`);
  return size;
}

async function download(ctx, type) {
  const options = parseDownloadArgs(ctx.args, type);
  const url = await validateUrl(options.url);
  const record = { chatId: ctx.chat, userId: ctx.sender.key, url, type };

  const job = async () => {
    await fs.mkdir(config.download.dir, { recursive: true });
    const dir = await fs.mkdtemp(path.join(config.download.dir, 'job-'));
    let info = null;
    try {
      await audit('download.started', { groupId: ctx.chat, actor: ctx.sender.key, detail: url });
      const args = [type, '--out', dir, '--max-mb', String(config.download.maxSizeMb),
        '--quality', options.quality, '--audio-format', options.format, '--', url];
      const result = await runPython(args, {
        outDir: dir,
        onEvent: (event) => {
          const notify = (promise) => promise.catch((e) => logger.warn({ err: e }, 'Progress message failed'));
          if (event.type === 'info') {
            info = event;
            notify((async () => {
              const image = event.thumbnail && (await thumbnail(event.thumbnail));
              await ctx.send(image ? { image, caption: describe(event) } : { text: describe(event) });
            })());
          } else if (event.type === 'progress' && event.percent === 50) notify(ctx.send({ text: '⬇️ 50% downloaded…' }));
        },
      });
      if (!result.done || path.dirname(path.resolve(result.done.file)) !== path.resolve(dir)) throw new DownloadError('UNKNOWN');
      const bytes = await deliver(ctx, type, result.done.file, info, url, options);
      await DownloadHistory.create({ ...record, status: 'completed', title: info.title, bytes });
      await audit('download.completed', { groupId: ctx.chat, actor: ctx.sender.key, detail: url });
    } catch (error) {
      await DownloadHistory.create({ ...record, status: 'failed', title: info?.title, error: error.code || 'UNKNOWN' });
      await audit('download.failed', { groupId: ctx.chat, actor: ctx.sender.key, detail: error.code || error.message });
      throw error;
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  };

  const { position, done } = downloadQueue.add(ctx.sender.key, job);
  // Attach a handler at once so a fast failure is never an unhandled rejection.
  const settled = done.then(() => null, (error) => error);
  await ctx.reply(position ? `🕒 Queued at position ${position}.` : '🔎 Fetching…');
  const error = await settled;
  if (error) throw error;
}

async function lookup(ctx, mode) {
  const { url } = parseDownloadArgs(ctx.args.slice(0, 1), 'video');
  const safe = await validateUrl(url);
  const { done } = downloadQueue.add(ctx.sender.key, () => runPython([mode, '--', safe], { timeoutMs: 90_000 }));
  const { info } = await done;
  const qualities = info.heights?.length ? info.heights.map((h) => `${h}p`).join(', ') : 'not reported';
  await ctx.reply(mode === 'formats'
    ? `*${info.title}*\nVideo qualities: ${qualities}\nAudio formats: ${Object.keys(AUDIO).join(', ')}`
    : `${describe(info)}\nQualities: ${qualities}`);
}

export default [
  cmd({ name: 'video', aliases: ['yt', 'mp4'], usage: '<url> [720p]', desc: 'Download video you have the right to save', example: '.video https://youtu.be/xxxx 480p', run: (ctx) => download(ctx, 'video') }),
  cmd({ name: 'song', aliases: ['mp3', 'audio'], usage: '<url> [mp3|m4a|opus|wav]', desc: 'Download audio you have the right to save', run: (ctx) => download(ctx, 'audio') }),
  cmd({ name: 'ytinfo', desc: 'Show media information', run: (ctx) => lookup(ctx, 'info') }),
  cmd({ name: 'formats', desc: 'List available qualities', run: (ctx) => lookup(ctx, 'formats') }),
];
