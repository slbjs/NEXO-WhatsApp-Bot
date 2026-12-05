import mongoose from 'mongoose';
import { config } from '../../config.js';
import { logger } from '../utils/logger.js';
import { ALL_MODELS } from './models.js';

export async function connectDatabase(uri = config.mongoUri) {
  mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected; driver will retry'));
  mongoose.connection.on('reconnected', () => logger.info('MongoDB reconnected'));
  for (let attempt = 1; ; attempt += 1) {
    try {
      await mongoose.connect(uri, { maxPoolSize: 10, serverSelectionTimeoutMS: 10_000, autoIndex: false });
      break;
    } catch (error) {
      logger.error({ attempt, error: error.message }, 'MongoDB connection failed');
      if (attempt >= 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }
  for (const model of ALL_MODELS) {
    await model.createIndexes().catch((error) => logger.warn({ model: model.modelName, error: error.message }, 'Index creation failed'));
  }
  logger.info('MongoDB connected');
}

export const disconnectDatabase = () => mongoose.disconnect();
