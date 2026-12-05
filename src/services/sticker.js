import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { UserError } from '../utils/text.js';

const run = promisify(execFile);
const clear = { r: 0, g: 0, b: 0, alpha: 0 };

export const imageSticker = (buffer) => sharp(buffer, { limitInputPixels: 40_000_000 })
  .rotate().resize(512, 512, { fit: 'contain', background: clear }).webp({ quality: 80 }).toBuffer();

/** Short video or GIF to animated sticker (first 6 seconds). */
export async function videoSticker(buffer) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexo-stk-'));
  try {
    const input = path.join(dir, 'in.mp4');
    const output = path.join(dir, 'out.webp');
    await fs.writeFile(input, buffer);
    for (const [fps, quality] of [[15, 50], [10, 30], [8, 15]]) {
      await run('ffmpeg', ['-y', '-protocol_whitelist', 'file', '-t', '6', '-i', input, '-vf',
        `fps=${fps},scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:-1:-1:color=#00000000`,
        '-loop', '0', '-an', '-c:v', 'libwebp', '-q:v', String(quality), output], { timeout: 60_000 });
      const result = await fs.readFile(output);
      if (result.length <= 1_000_000) return result;
    }
    throw new UserError('That video is too complex for a sticker. Try a shorter one.');
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError(error.code === 'ENOENT' ? 'FFmpeg is not installed.' : 'Could not convert that video.');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
