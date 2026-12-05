import sharp from 'sharp';
import { ROLE } from '../../services/permissions.js';
import { audit } from '../../database/repo.js';
import { UserError } from '../../utils/text.js';

const cmd = (def) => ({ category: 'Group Management', group: true, botAdmin: true, role: ROLE.admin, ...def });
const changed = (ctx, detail) => audit('group.settings', { groupId: ctx.chat, actor: ctx.sender.key, detail });

const toggle = (name, setting, desc, done) => cmd({
  name, desc,
  run: async (ctx) => {
    await ctx.sock.groupSettingUpdate(ctx.chat, setting);
    await changed(ctx, setting);
    await ctx.reply(done);
  },
});

export default [
  toggle('open', 'not_announcement', 'Everyone can send messages', '🔓 Group opened.'),
  toggle('close', 'announcement', 'Only admins can send messages', '🔒 Group closed.'),
  toggle('lock', 'locked', 'Only admins can edit group info', '🔒 Group info locked.'),
  toggle('unlock', 'unlocked', 'Everyone can edit group info', '🔓 Group info unlocked.'),
  cmd({
    name: 'setname', usage: '<name>', desc: 'Change the group name',
    run: async (ctx) => {
      if (!ctx.argText || ctx.argText.length > 100) throw new UserError('Give a name of 1 to 100 characters.');
      await ctx.sock.groupUpdateSubject(ctx.chat, ctx.argText);
      await changed(ctx, 'name');
      await ctx.reply('✅ Name updated.');
    },
  }),
  cmd({
    name: 'setdesc', usage: '<text>', desc: 'Change the group description',
    run: async (ctx) => {
      if (!ctx.argText || ctx.argText.length > 2048) throw new UserError('Give a description of 1 to 2048 characters.');
      await ctx.sock.groupUpdateDescription(ctx.chat, ctx.argText);
      await changed(ctx, 'description');
      await ctx.reply('✅ Description updated.');
    },
  }),
  cmd({
    name: 'setpp', desc: 'Set group photo (send or reply to an image)',
    run: async (ctx) => {
      const media = await ctx.media(['imageMessage']);
      if (!media) throw new UserError('Send an image with .setpp as caption, or reply to an image.');
      const jpeg = await sharp(media.buffer).rotate().resize(640, 640, { fit: 'cover' }).jpeg().toBuffer();
      await ctx.sock.updateProfilePicture(ctx.chat, jpeg);
      await changed(ctx, 'photo');
      await ctx.reply('✅ Group photo updated.');
    },
  }),
  cmd({
    name: 'grouplink', desc: 'Show the invite link',
    run: async (ctx) => ctx.reply(`https://chat.whatsapp.com/${await ctx.sock.groupInviteCode(ctx.chat)}`),
  }),
  cmd({
    name: 'resetlink', aliases: ['revokeinvite'], desc: 'Revoke the invite link and make a new one',
    run: async (ctx) => {
      const code = await ctx.sock.groupRevokeInvite(ctx.chat);
      await changed(ctx, 'invite reset');
      await ctx.reply(`✅ Old link revoked.\nNew: https://chat.whatsapp.com/${code}`);
    },
  }),
];
