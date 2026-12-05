import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const int = (v, d) => (Number.isFinite(Number.parseInt(v, 10)) && Number.parseInt(v, 10) > 0 ? Number.parseInt(v, 10) : d);

export const config = {
  botName: 'NEXO',
  version: '1.0.0',
  prefix: env.COMMAND_PREFIX || '.',
  timezone: env.TIMEZONE || 'Asia/Colombo',
  mongoUri: env.MONGODB_URI || 'mongodb://127.0.0.1:27017/nexo',
  owners: (env.BOT_OWNER_NUMBER || '').split(',').map((n) => n.replace(/\D/g, '')).filter(Boolean),
  // Optional: log in with an 8-character code instead of a QR (digits only, country code first).
  pairingNumber: (env.PAIRING_NUMBER || '').replace(/\D/g, ''),
  sessionPath: path.resolve(ROOT, env.SESSION_PATH || './session'),
  logLevel: env.LOG_LEVEL || 'info',
  download: {
    dir: path.resolve(ROOT, env.DOWNLOAD_PATH || './temp/downloads'),
    maxSizeMb: int(env.MAX_DOWNLOAD_SIZE_MB, 64),
    concurrency: int(env.MAX_CONCURRENT_DOWNLOADS, 2),
    timeoutMs: int(env.DOWNLOAD_TIMEOUT_SECONDS, 600) * 1000,
    maxQueue: 10,
    sendAsDocumentAboveMb: 16,
    python: env.PYTHON_BIN || 'python3',
    script: path.join(ROOT, 'python', 'downloader.py'),
  },
  ai: {
    apiKey: env.OPENAI_API_KEY || '',
    model: env.OPENAI_MODEL || 'gpt-4o-mini',
    contextMessages: 10,
    maxPromptChars: 4000,
    perUserPerMinute: 5,
    historyTtlDays: 7,
  },
};
