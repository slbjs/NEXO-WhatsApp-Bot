import { GROUP, U, TEST_DB, fakeSock, message } from './helpers.js';
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../src/database/connect.js';
import { handleMessage } from '../src/handlers/messages.js';
import { resetLimits, parseCommand } from '../src/handlers/commands.js';
import { resetSecurity } from '../src/middleware/security.js';
import { commandMap } from '../src/commands/index.js';
import { invalidate } from '../src/services/groups.js';
import { clearGroupCache, getGroup, updateGroup } from '../src/database/repo.js';
import { onParticipants } from '../src/events/participants.js';
import { runDue } from '../src/services/scheduler.js';
import { setAiClient } from '../src/services/ai.js';
import { createBackup, restoreBackup } from '../src/database/backup.js';
import * as M from '../src/database/models.js';

let sock;
before(async () => {
  await connectDatabase(TEST_DB);
  for (const model of M.ALL_MODELS) await model.deleteMany({});
});
after(() => disconnectDatabase());
beforeEach(async () => {
  sock = fakeSock();
  invalidate(GROUP);
  resetLimits();
  resetSecurity();
});

async function send(from, text, options) {
  sock.sent.length = 0;
  resetLimits();
  await handleMessage(sock, message(from, text, options));
  return sock.texts();
}
const failed = () => sock.sent.filter((s) => s.content.text?.startsWith('❌')).map((s) => s.content.text);
const ok = async (...args) => { const out = await send(...args); assert.deepEqual(failed(), [], args[1]); return out; };

test('every command in the specification exists', () => {
  const spec = ('help menu ping alive info botinfo rules admins groupinfo owner kick add promote demote warn warnings resetwarn '
    + 'mute unmute tagall hidetag listmembers membercount profile open close lock unlock setname setdesc setpp grouplink '
    + 'resetlink revokeinvite ban unban antilink antispam antiflood antibadword delete purge slowmode sticker toimg qr '
    + 'shorturl weather translate calculate time poll welcome goodbye setwelcome setgoodbye schedule reminder autoreply '
    + 'level leaderboard topactive activity backup video yt mp4 song mp3 audio ytinfo formats').split(' ');
  assert.deepEqual(spec.filter((n) => !commandMap.has(n)), []);
});

test('parser is case-insensitive and ignores ordinary dots', () => {
  assert.equal(parseCommand('.PiNg').name, 'ping');
  assert.equal(parseCommand('...'), null);
  assert.equal(parseCommand('. ping'), null);
});

test('general commands', async () => {
  for (const cmd of ['.help', '.menu', '.help warn', '.help moderation', '.ping', '.alive', '.info', '.botinfo', '.rules', '.admins', '.groupinfo', '.owner']) {
    assert.ok(await ok(U.alice, cmd), cmd);
  }
  await ok(U.admin, '.setrules Be kind');
  assert.match(await ok(U.alice, '.rules'), /Be kind/);
});

test('members cannot run privileged commands', async () => {
  for (const cmd of ['.kick 94770000005', '.ban 94770000005', '.setname X', '.antilink on', '.tagall', '.warn 94770000005', '.backup', '.addmod 94770000004']) {
    assert.match(await send(U.alice, cmd), /Permission denied/, cmd);
  }
  assert.equal(sock.calls.length, 0);
});

test('owner, bot and peers are protected', async () => {
  assert.match(await send(U.admin, '.kick', { mention: U.owner }), /owner is protected/);
  assert.match(await send(U.admin, '.warn', { mention: U.bot }), /myself/);
  assert.match(await send(U.admin, '.demote', { mention: U.owner }), /protected/);
  await ok(U.admin, '.addmod', { mention: U.mod });
  assert.match(await send(U.mod, '.warn', { mention: U.admin }), /equal or higher/);
  assert.match(await send(U.mod, '.kick', { mention: U.alice }), /Permission denied/);
});

test('member management', async () => {
  await ok(U.admin, '.kick', { mention: U.bob });
  assert.deepEqual(sock.calls.at(-1), ['participants', GROUP, [U.bob], 'remove']);
  await ok(U.admin, '.add +94771112222');
  await ok(U.admin, '.promote', { mention: U.alice });
  await ok(U.admin, '.demote', { mention: U.alice });
  for (const cmd of ['.tagall hi', '.hidetag hi', '.listmembers', '.membercount', '.mods', '.profile']) await ok(U.admin, cmd);
  await ok(U.alice, '.rep', { mention: U.bob });
  await ok(U.alice, '.profile', { mention: U.bob });
  await ok(U.admin, '.delmod', { mention: U.mod });
  await ok(U.admin, '.addmod', { mention: U.mod });
});

test('third warning removes the member', async () => {
  await ok(U.admin, '.setwarn 3 kick 30');
  await ok(U.mod, '.warn @94770000005 one', { mention: U.bob });
  await ok(U.mod, '.warn two', { mention: U.bob });
  assert.match(await ok(U.bob, '.warnings'), /2 active/);
  assert.match(await ok(U.mod, '.warn three', { mention: U.bob }), /limit reached/);
  assert.equal(sock.calls.at(-1)[3], 'remove');
  await ok(U.mod, '.warn again', { mention: U.bob });
  await ok(U.admin, '.resetwarn', { mention: U.bob });
  assert.equal(await M.Warning.countDocuments(), 0);
});

test('mute deletes messages until unmute', async () => {
  await ok(U.mod, '.mute 10m', { mention: U.alice });
  await send(U.alice, 'hello');
  assert.ok(sock.sent[0].content.delete);
  await ok(U.mod, '.unmute', { mention: U.alice });
  await send(U.alice, 'hello again');
  assert.equal(sock.sent.length, 0);
});

test('group management', async () => {
  for (const cmd of ['.open', '.close', '.lock', '.unlock', '.setname New', '.setdesc About', '.grouplink', '.resetlink', '.revokeinvite']) await ok(U.admin, cmd);
  assert.deepEqual(sock.calls.filter((c) => c[0] === 'groupSettingUpdate').map((c) => c[2]), ['not_announcement', 'announcement', 'locked', 'unlocked']);
  assert.match(await send(U.admin, '.setpp'), /Send an image/);
});

test('bot reports when it is not a group admin', async () => {
  sock.meta.participants[0].admin = null;
  assert.match(await send(U.admin, '.close'), /Make me a group admin/);
});

test('ban blocks rejoining and unban lifts it', async () => {
  await ok(U.admin, '.ban spam', { mention: U.bob });
  sock.calls.length = 0;
  await onParticipants(sock, { id: GROUP, participants: [{ id: U.bob }], action: 'add' });
  assert.equal(sock.calls[0][3], 'remove');
  await ok(U.admin, '.unban 94770000005');
});

test('anti-link, allow list, admin exemption', async () => {
  await ok(U.admin, '.antilink on');
  await ok(U.admin, '.allowlink add youtube.com');
  await ok(U.admin, '.allowlink list');
  await send(U.alice, 'see https://www.youtube.com/watch?v=1');
  assert.equal(sock.sent.length, 0);
  await send(U.admin, 'see evil.com');
  assert.equal(sock.sent.length, 0);
  await send(U.alice, 'see evil.com/x');
  assert.ok(sock.sent[0].content.delete);
  assert.match(sock.texts(), /Unauthorized link/);
  await ok(U.admin, '.antilink off');
  await ok(U.admin, '.resetwarn', { mention: U.alice });
});

test('anti-spam, anti-flood, bad words, slow mode', async () => {
  await ok(U.admin, '.antispam on');
  for (let i = 0; i < 3; i += 1) await send(U.alice, 'buy now');
  assert.ok(sock.sent.some((s) => s.content.delete));
  await ok(U.admin, '.antispam off');

  resetSecurity();
  await ok(U.admin, '.antiflood on');
  await ok(U.admin, '.setflood 5 10 delete');
  for (let i = 0; i < 6; i += 1) await send(U.alice, `msg ${i}`);
  assert.ok(sock.sent[0].content.delete);
  await ok(U.admin, '.antiflood off');

  await ok(U.admin, '.badword add මෝඩ');
  await ok(U.admin, '.badword add darn');
  await ok(U.admin, '.antibadword on');
  resetSecurity();
  await send(U.alice, 'darning socks');
  assert.equal(sock.sent.length, 0);
  await send(U.alice, 'oh DARN!');
  assert.ok(sock.sent[0].content.delete);
  await ok(U.admin, '.badword del darn');
  await ok(U.admin, '.antibadword off');

  await ok(U.admin, '.slowmode 60');
  await send(U.alice, 'a');
  await send(U.alice, 'b');
  assert.ok(sock.sent[0].content.delete);
  await ok(U.admin, '.slowmode off');
  await ok(U.admin, '.antibot on');
  await ok(U.admin, '.aispam on');
  await ok(U.admin, '.antibot off');
  await ok(U.admin, '.aispam off');
});

test('delete, purge, logs', async () => {
  await ok(U.mod, '.delete', { quoted: { conversation: 'bad' }, quotedFrom: U.alice });
  assert.equal(sock.sent[0].content.delete.participant, U.alice);
  await send(U.alice, 'x1');
  await send(U.alice, 'x2');
  assert.match(await ok(U.admin, '.purge 2'), /Deleted 2/);
  assert.match(await ok(U.admin, '.logs'), /message/);
});

test('welcome and goodbye', async () => {
  await ok(U.admin, '.welcome on');
  await ok(U.admin, '.setwelcome Hi {user} to {group}');
  await ok(U.admin, '.goodbye on');
  await ok(U.admin, '.setgoodbye Bye {user}');
  sock.sent.length = 0;
  await onParticipants(sock, { id: GROUP, participants: [{ id: U.alice }], action: 'add' });
  assert.ok(Buffer.isBuffer(sock.sent[0].content.image));
  assert.match(sock.sent[0].content.caption, /Hi @94770000004 to Test Group[\s\S]*Be kind/);
  sock.sent.length = 0;
  await onParticipants(sock, { id: GROUP, participants: [{ id: U.alice }], action: 'remove' });
  assert.match(sock.texts(), /Bye @94770000004/);
  await ok(U.admin, '.welcome image off');
  await ok(U.admin, '.welcome rules off');
});

test('schedule, reminder, autoreply', async () => {
  await ok(U.admin, '.schedule 10m line one\nline two');
  await ok(U.admin, '.schedule daily 08:00 Good morning');
  assert.match(await ok(U.admin, '.schedule list'), /line one\nline two/);
  await ok(U.alice, '.reminder 5m check oven');
  await ok(U.alice, '.reminder list');
  sock.sent.length = 0;
  assert.equal(await runDue(sock, new Date(Date.now() + 11 * 60_000)) >= 2, true);
  assert.match(sock.texts(), /Reminder @94770000004: check oven/);
  await ok(U.admin, '.schedule cancel 1');
  assert.equal(await M.ScheduledMessage.countDocuments(), 0);

  await ok(U.admin, '.autoreply add price | See the pinned post');
  await ok(U.admin, '.autoreply on');
  await ok(U.admin, '.autoreply list');
  assert.match(await send(U.alice, 'what price'), /pinned post/);
  await ok(U.admin, '.autoreply del price');
  await ok(U.admin, '.autoreply off');
});

test('utilities that work offline', async () => {
  assert.match(await ok(U.alice, '.calculate (2+3)*4^2'), /80/);
  assert.match(await send(U.alice, '.calc process.exit()'), /❌/);
  await ok(U.alice, '.time');
  await ok(U.alice, '.qr hello');
  assert.ok(Buffer.isBuffer(sock.sent[0].content.image));
  await ok(U.alice, '.poll Lunch? | Rice | Kottu');
  assert.deepEqual(sock.sent[0].content.poll.values, ['Rice', 'Kottu']);
  for (const cmd of ['.sticker', '.toimg']) assert.match(await send(U.alice, cmd), /❌/);
  for (const cmd of ['.level', '.leaderboard', '.topactive', '.activity']) await ok(U.alice, cmd);
});

test('AI commands with a stubbed OpenAI client', async () => {
  assert.match(await send(U.alice, '.ai hi'), /not configured/);
  const seen = [];
  setAiClient({ chat: { completions: { create: async (req) => { seen.push(req); return { choices: [{ message: { content: 'STUB' } }] }; } } } });
  await send(U.alice, 'call me on +94 77 123 4567');
  await send(U.alice, 'second message');
  for (const cmd of ['.ai hello', '.ask again', '.translate si Good morning', '.explain warn', '.summarize']) {
    assert.match(await ok(U.alice, cmd), /STUB/, cmd);
  }
  assert.doesNotMatch(JSON.stringify(seen), /123 4567/);
  await ok(U.alice, '.aiclear');
  assert.match(await send(U.alice, '.ai one more'), /AI limit reached/);
  setAiClient({ chat: { completions: { create: async () => ({ choices: [{ message: { content: 'STUB' } }] }) } } }); // resets the limiter
  assert.match(await ok(U.alice, 'hey bot', { mention: U.bot }), /STUB/);
  await ok(U.admin, '.groupai off');
  assert.match(await send(U.alice, '.ai hi'), /turned off/);
  await ok(U.admin, '.groupai on');
  setAiClient(null);
});

test('downloader rejects unsafe input before running anything', async () => {
  for (const cmd of ['.video', '.video http://127.0.0.1/a', '.song http://[::1]/a', '.mp4 http://169.254.169.254/x',
    '.yt file:///etc/passwd', '.ytinfo http://10.0.0.1/', '.formats http://localhost/']) {
    assert.match(await send(U.alice, cmd), /❌/, cmd);
  }
});

test('backup goes privately and restore brings data back', async () => {
  await ok(U.owner, '.backup');
  const file = sock.sent.find((s) => s.content.document);
  assert.equal(file.jid, U.owner);
  await updateGroup(GROUP, { rules: 'changed' });
  const snapshot = await createBackup();
  await M.Group.deleteMany({});
  clearGroupCache();
  assert.ok((await restoreBackup(snapshot)).restored > 0);
  assert.equal((await getGroup(GROUP)).rules, 'changed');
  await assert.rejects(restoreBackup(Buffer.from('junk')), /not a readable/);
  assert.match(await send(U.owner, '.restore'), /private chat/);
  assert.ok(mongoose.connection.readyState === 1);
});

test('LID-addressed groups still recognise the owner and admins', async () => {
  sock.meta.participants = [
    { id: '111@lid', phoneNumber: U.bot, admin: 'admin' },
    { id: '222@lid', phoneNumber: U.owner },
    { id: '333@lid', phoneNumber: U.alice },
  ];
  invalidate(GROUP);
  await M.Warning.deleteMany({});
  await ok('222@lid', '.close');
  await ok('222@lid', '.warn', { mention: '333@lid' });
  assert.equal((await M.Warning.findOne({}).sort({ createdAt: -1 }).lean()).userId, U.alice);
});

test('commands from the linked phone count as owner; bot output is ignored', async () => {
  await ok(U.bot, '.setrules From phone', { fromMe: true });
  sock.sent.length = 0;
  await handleMessage(sock, message(U.bot, 'plain note', { fromMe: true }));
  assert.equal(sock.sent.length, 0);
});
