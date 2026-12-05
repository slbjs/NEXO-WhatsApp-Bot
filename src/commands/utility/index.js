import QRCode from 'qrcode';
import sharp from 'sharp';
import { imageSticker, videoSticker } from '../../services/sticker.js';
import { calculate } from '../../services/calculator.js';
import { weather, shorten } from '../../services/web.js';
import { config } from '../../../config.js';
import { formatDate } from '../../utils/time.js';
import { UserError } from '../../utils/text.js';

const cmd = (def) => ({ category: 'Utilities', ...def });

export default [
  cmd({
    name: 'sticker', aliases: ['s'], desc: 'Make a sticker from an image or short video',
    run: async (ctx) => {
      const media = await ctx.media(['imageMessage', 'videoMessage']);
      if (!media) throw new UserError('Send or reply to an image or short video.');
      const sticker = media.type === 'imageMessage' ? await imageSticker(media.buffer) : await videoSticker(media.buffer);
      await ctx.send({ sticker }, { quoted: ctx.msg });
    },
  }),
  cmd({
    name: 'toimg', desc: 'Convert a sticker to an image (first frame)',
    run: async (ctx) => {
      const media = await ctx.media(['stickerMessage']);
      if (!media) throw new UserError('Reply to a sticker with .toimg');
      if (media.node.isLottie) throw new UserError('Lottie stickers cannot be converted.');
      await ctx.send({ image: await sharp(media.buffer).png().toBuffer() }, { quoted: ctx.msg });
    },
  }),
  cmd({
    name: 'qr', usage: '<text>', desc: 'Make a QR code',
    run: async (ctx) => {
      if (!ctx.argText || ctx.argText.length > 1000) throw new UserError('Give 1 to 1000 characters of text.');
      await ctx.send({ image: await QRCode.toBuffer(ctx.argText, { width: 512 }) }, { quoted: ctx.msg });
    },
  }),
  cmd({
    name: 'shorturl', usage: '<url>', desc: 'Shorten a link (via is.gd)',
    run: async (ctx) => {
      if (!ctx.args[0]) throw new UserError('Usage: .shorturl https://example.com/long');
      await ctx.reply(await shorten(ctx.args[0]));
    },
  }),
  cmd({
    name: 'weather', usage: '<city>', desc: 'Current weather', example: '.weather Colombo',
    run: async (ctx) => {
      if (!ctx.argText || ctx.argText.length > 80) throw new UserError('Usage: .weather Colombo');
      await ctx.reply(await weather(ctx.argText));
    },
  }),
  cmd({ name: 'calculate', aliases: ['calc'], usage: '<expression>', desc: 'Arithmetic', example: '.calc (2+3)*4', run: (ctx) => ctx.reply(`🧮 ${calculate(ctx.argText)}`) }),
  cmd({ name: 'time', desc: 'Current date and time', run: (ctx) => ctx.reply(`🕒 ${formatDate(new Date())} (${config.timezone})`) }),
  cmd({
    name: 'poll', group: true, usage: 'Question | Option 1 | Option 2', desc: 'Create a poll', example: '.poll Lunch? | Rice | Kottu',
    run: async (ctx) => {
      const [name, ...options] = ctx.argText.split('|').map((s) => s.trim()).filter(Boolean);
      const values = [...new Set(options)];
      if (!name || values.length < 2 || values.length > 12) throw new UserError('Usage: .poll Question | A | B (2 to 12 options)');
      await ctx.send({ poll: { name: name.slice(0, 255), values, selectableCount: 1 } });
    },
  }),
];
