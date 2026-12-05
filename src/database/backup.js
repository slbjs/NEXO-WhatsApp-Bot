import { gzipSync, gunzipSync } from 'node:zlib';
import mongoose from 'mongoose';
import { ALL_MODELS } from './models.js';
import { clearGroupCache } from './repo.js';
import { UserError } from '../utils/text.js';

// AI chats are short-lived private data, so they are left out.
const INCLUDED = () => ALL_MODELS.filter((m) => m.modelName !== 'AiConversation');
const { EJSON } = mongoose.mongo.BSON;

export async function createBackup() {
  const data = {};
  for (const model of INCLUDED()) data[model.collection.name] = await model.find().lean();
  return gzipSync(EJSON.stringify({ app: 'nexo', version: 1, createdAt: new Date(), data }, { relaxed: false }));
}

/** Upserts every document by _id. Does not delete newer data. */
export async function restoreBackup(buffer) {
  let parsed;
  try {
    parsed = EJSON.parse(gunzipSync(buffer, { maxOutputLength: 200 * 1024 * 1024 }).toString('utf8'), { relaxed: true });
  } catch {
    throw new UserError('That file is not a readable NEXO backup.');
  }
  if (parsed?.app !== 'nexo' || !parsed.data) throw new UserError('That file is not a NEXO backup.');
  let restored = 0;
  let skipped = 0;
  for (const model of INCLUDED()) {
    for (const raw of parsed.data[model.collection.name] || []) {
      try {
        const doc = model.hydrate(raw).toObject({ depopulate: true });
        await model.collection.replaceOne({ _id: doc._id }, doc, { upsert: true });
        restored += 1;
      } catch {
        skipped += 1;
      }
    }
  }
  clearGroupCache();
  return { restored, skipped };
}
