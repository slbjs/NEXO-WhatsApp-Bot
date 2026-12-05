import mongoose from 'mongoose';
import { config } from '../../config.js';

const { Schema, model } = mongoose;
const str = { type: String, default: '' };
const bool = (value = false) => ({ type: Boolean, default: value });
const num = (value = 0) => ({ type: Number, default: value });
const create = (name, collection, fields, indexes = []) => {
  const schema = new Schema(fields, { timestamps: true, minimize: false });
  for (const [keys, options] of indexes) schema.index(keys, options);
  return model(name, schema, collection);
};

export const User = create('User', 'users', {
  userId: { type: String, required: true },
  name: str,
  reputation: num(),
}, [[{ userId: 1 }, { unique: true }]]);

export const Group = create('Group', 'groups', {
  groupId: { type: String, required: true },
  rules: str,
  moderators: { type: [String], default: [] },
  muted: { type: [{ userId: String, until: Date, _id: false }], default: [] },
  antilink: bool(), allowedDomains: { type: [String], default: [] },
  antispam: bool(), antiflood: bool(), floodMax: num(5), floodWindow: num(10),
  floodAction: { type: String, enum: ['warn', 'mute', 'kick', 'delete'], default: 'warn' },
  antibadword: bool(), badWords: { type: [String], default: [] },
  antibot: bool(), aispam: bool(),
  slowmode: num(),
  maxWarnings: num(3),
  warnAction: { type: String, enum: ['kick', 'ban', 'mute', 'none'], default: 'kick' },
  warnExpiryDays: num(30),
  autoreply: bool(),
  replies: { type: [{ trigger: String, response: String, _id: false }], default: [] },
  ai: bool(true),
}, [[{ groupId: 1 }, { unique: true }]]);

export const Warning = create('Warning', 'warnings', {
  groupId: String, userId: String, reason: str, by: String,
  expiresAt: { type: Date, default: null },
}, [[{ groupId: 1, userId: 1 }]]);

export const BannedUser = create('BannedUser', 'banned_users', {
  groupId: String, userId: String, aliases: [String], by: String, reason: str,
}, [[{ groupId: 1, userId: 1 }, { unique: true }]]);

export const ModLog = create('ModLog', 'moderation_logs', {
  groupId: str, event: String, actor: str, target: str, detail: str,
}, [[{ groupId: 1, createdAt: -1 }], [{ createdAt: 1 }, { expireAfterSeconds: 90 * 86400 }]]);

const greeting = { groupId: { type: String, required: true }, enabled: bool(), message: str };
export const WelcomeSetting = create('WelcomeSetting', 'welcome_settings',
  { ...greeting, image: bool(true), sendRules: bool(true) }, [[{ groupId: 1 }, { unique: true }]]);
export const GoodbyeSetting = create('GoodbyeSetting', 'goodbye_settings',
  greeting, [[{ groupId: 1 }, { unique: true }]]);

export const ScheduledMessage = create('ScheduledMessage', 'scheduled_messages', {
  chatId: String, createdBy: String, text: String, dueAt: Date,
  daily: bool(), kind: { type: String, default: 'schedule' }, mention: str,
  attempts: num(),
}, [[{ dueAt: 1 }], [{ chatId: 1 }]]);

export const BotSetting = create('BotSetting', 'bot_settings', {
  key: { type: String, required: true }, value: Schema.Types.Mixed,
}, [[{ key: 1 }, { unique: true }]]);

export const Activity = create('Activity', 'user_activity', {
  groupId: String, userId: String, name: str,
  joinedAt: { type: Date, default: null },
  messageCount: num(), xp: num(), lastXpAt: { type: Date, default: null },
  lastActive: { type: Date, default: null },
}, [[{ groupId: 1, userId: 1 }, { unique: true }], [{ groupId: 1, messageCount: -1 }]]);

export const DownloadHistory = create('DownloadHistory', 'download_history', {
  chatId: String, userId: String, url: String, type: String, status: String,
  title: str, bytes: num(), error: str,
}, [[{ createdAt: 1 }, { expireAfterSeconds: 30 * 86400 }]]);

export const AiConversation = create('AiConversation', 'ai_conversations', {
  chatId: String, userId: String, role: String, content: String,
}, [[{ chatId: 1, userId: 1, createdAt: -1 }], [{ createdAt: 1 }, { expireAfterSeconds: config.ai.historyTtlDays * 86400 }]]);

export const ALL_MODELS = [User, Group, Warning, BannedUser, ModLog, WelcomeSetting, GoodbyeSetting,
  ScheduledMessage, BotSetting, Activity, DownloadHistory, AiConversation];
