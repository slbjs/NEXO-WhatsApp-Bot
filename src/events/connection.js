import fs from 'node:fs/promises';
import makeWASocket, {
  Browsers, DisconnectReason, makeCacheableSignalKeyStore, useMultiFileAuthState,
} from 'baileys';
import qrcode from 'qrcode-terminal';
import { config } from '../../config.js';
import { logger } from '../utils/logger.js';
import { audit } from '../database/repo.js';
import { cachedMetadata, invalidate } from '../services/groups.js';
import { markSent, recall } from '../services/messages.js';
import { onMessages, onMessageUpdates } from '../handlers/messages.js';
import { onParticipants } from './participants.js';

export const state = { sock: null, connected: false, since: null, stopping: false };
let attempts = 0;
let timer = null;

export function reconnectDelay(attempt) {
  return Math.min(60_000, 2000 * 2 ** Math.min(attempt, 5));
}

export async function startSocket() {
  await fs.mkdir(config.sessionPath, { recursive: true, mode: 0o700 });
  await fs.chmod(config.sessionPath, 0o700);
  const { state: auth, saveCreds } = await useMultiFileAuthState(config.sessionPath);
  const waLogger = logger.child({ module: 'baileys' }, { level: 'warn' });

  const sock = makeWASocket({
    auth: { creds: auth.creds, keys: makeCacheableSignalKeyStore(auth.keys, waLogger) },
    logger: waLogger,
    browser: Browsers.ubuntu('NEXO'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    getMessage: async (key) => recall(key.id),
    cachedGroupMetadata: async (jid) => cachedMetadata(jid),
  });

  // Remember what the bot sends, so its own messages are never treated as owner commands.
  const send = sock.sendMessage.bind(sock);
  sock.sendMessage = async (...args) => {
    const sent = await send(...args);
    markSent(sent);
    return sent;
  };
  state.sock = sock;
  let pairingRequested = false;

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('messages.upsert', (event) => onMessages(sock, event).catch((error) => logger.error({ err: error }, 'messages.upsert failed')));
  sock.ev.on('messages.update', (updates) => onMessageUpdates(sock, updates).catch((error) => logger.error({ err: error }, 'messages.update failed')));
  sock.ev.on('group-participants.update', (event) => onParticipants(sock, event).catch((error) => logger.error({ err: error }, 'participants.update failed')));
  sock.ev.on('groups.update', (updates) => updates.forEach((u) => invalidate(u.id)));

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr && config.pairingNumber && !auth.creds.registered) {
      if (!pairingRequested) {
        pairingRequested = true;
        try {
          const code = await sock.requestPairingCode(config.pairingNumber);
          console.log(`\nPairing code: ${code}\nWhatsApp > Linked devices > Link a device > Link with phone number instead\n`);
        } catch (error) {
          pairingRequested = false;
          logger.error({ err: error }, 'Could not get a pairing code');
        }
      }
    } else if (qr) {
      console.log('\nScan this QR: WhatsApp > Linked devices > Link a device\n');
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') {
      attempts = 0;
      state.connected = true;
      state.since = new Date();
      await audit('connection.open');
    }
    if (connection !== 'close') return;
    state.connected = false;
    const code = lastDisconnect?.error?.output?.statusCode;
    await audit('connection.close', { detail: `code ${code}` });
    if (state.stopping) return;
    if (code === DisconnectReason.loggedOut || code === DisconnectReason.connectionReplaced) {
      logger.fatal({ code }, code === DisconnectReason.loggedOut
        ? `Logged out. Delete ${config.sessionPath} and scan a new QR.`
        : 'Another process is using this session. Stop it, then restart.');
      process.exit(code === DisconnectReason.loggedOut ? 78 : 79);
    }
    const delay = code === DisconnectReason.restartRequired ? 500 : reconnectDelay(attempts++);
    logger.warn({ code, delay }, 'Reconnecting');
    clearTimeout(timer);
    const retry = () => startSocket().catch((error) => {
      logger.error({ err: error }, 'Reconnect failed');
      timer = setTimeout(retry, reconnectDelay(attempts++));
    });
    timer = setTimeout(retry, delay);
  });

  return sock;
}

export function stopSocket() {
  state.stopping = true;
  clearTimeout(timer);
  state.sock?.end(undefined);
}
