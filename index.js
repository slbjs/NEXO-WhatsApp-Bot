import fs from 'node:fs/promises';
import { config } from './config.js';
import { logger } from './src/utils/logger.js';
import { connectDatabase, disconnectDatabase } from './src/database/connect.js';
import { startSocket, stopSocket, state } from './src/events/connection.js';
import { startScheduler, stopScheduler } from './src/services/scheduler.js';
import { downloadQueue } from './src/services/downloader.js';

async function main() {
  if (!config.owners.length) logger.warn('BOT_OWNER_NUMBER is empty: only the linked number itself has owner rights');
  // Remove leftovers from a previous crash.
  await fs.rm(config.download.dir, { recursive: true, force: true });
  await fs.mkdir(config.download.dir, { recursive: true });
  await connectDatabase();
  await startSocket();
  startScheduler(() => (state.connected ? state.sock : null));
}

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'Shutting down');
  const force = setTimeout(() => process.exit(1), 10_000);
  stopScheduler();
  downloadQueue.shutdown();
  stopSocket();
  await disconnectDatabase().catch(() => {});
  clearTimeout(force);
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (error) => logger.error({ err: error }, 'Unhandled rejection'));
process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Uncaught exception; exiting for PM2 restart');
  process.exit(1);
});

main().catch((error) => {
  logger.fatal({ err: error }, 'Startup failed');
  process.exit(1);
});
