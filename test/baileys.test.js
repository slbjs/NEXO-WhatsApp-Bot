import { U } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import makeWASocket, { generateWAMessageContent, initAuthCreds } from 'baileys';
import sharp from 'sharp';
import pino from 'pino';

test('installed Baileys has every socket method the bot calls', () => {
  const sock = makeWASocket({ auth: { creds: initAuthCreds(), keys: { get: async () => ({}), set: async () => {} } }, logger: pino({ level: 'silent' }), waWebSocketUrl: 'ws://127.0.0.1:1' });
  for (const name of ['sendMessage', 'groupMetadata', 'groupParticipantsUpdate', 'groupSettingUpdate', 'groupUpdateSubject',
    'groupUpdateDescription', 'groupInviteCode', 'groupRevokeInvite', 'updateProfilePicture', 'profilePictureUrl', 'onWhatsApp', 'updateMediaMessage']) {
    assert.equal(typeof sock[name], 'function', name);
  }
  assert.equal(typeof sock.signalRepository.lidMapping.getPNForLID, 'function');
  sock.ev.removeAllListeners('connection.update');
  sock.end(undefined);
});

test('installed Baileys builds every message type the bot sends', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'b-'));
  const video = path.join(dir, 'v.mp4');
  const audio = path.join(dir, 'a.mp3');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=160x120:rate=10', '-pix_fmt', 'yuv420p', video]);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', audio]);
  const image = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#0f0' } }).png().toBuffer();
  const upload = async () => ({ mediaUrl: 'https://example.invalid/x', directPath: '/x' });
  const contents = [
    { text: 'hi', mentions: [U.alice] }, { image, caption: 'c' }, { video: { url: video }, mimetype: 'video/mp4', caption: 'c' },
    { audio: { url: audio }, mimetype: 'audio/mpeg' }, { document: { url: audio }, mimetype: 'audio/mpeg', fileName: 'a.mp3' },
    { sticker: await sharp(image).webp().toBuffer() }, { poll: { name: 'q', values: ['a', 'b'], selectableCount: 1 } },
    { delete: { remoteJid: 'x@g.us', id: '1', participant: U.alice } },
  ];
  for (const content of contents) assert.ok(await generateWAMessageContent(content, { upload }), Object.keys(content)[0]);
  await fs.rm(dir, { recursive: true, force: true });
});
