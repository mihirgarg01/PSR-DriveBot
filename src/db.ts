import nedb from '@seald-io/nedb';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { env } from './config.js';

export type AlertStatus = 'open' | 'pending' | 'revoked' | 'general' | 'temporary' | 'dismissed';
export type ActionKind = 'revoke' | 'general' | 'temporary';

export interface StateDoc {
  _id: string;
  cursor: Date;
}

export interface SeenEventDoc {
  _id: string;
  seenAt: Date;
}

export interface AlertDoc {
  _id: string;
  source: 'watcher' | 'audit';
  driveId: string;
  driveName: string;
  fileId: string;
  fileName: string;
  fileUrl: string;
  /** The external email (or "anyone"/domain description) that has access. */
  targetEmail: string;
  /** Group buttons only make sense for individual users. */
  targetType: 'user' | 'group' | 'anyone' | 'domain';
  /** Who granted access; only known for watcher alerts. */
  actorEmail?: string;
  role: string;
  /** Drive permission ID, when known (audit alerts). */
  permissionId?: string;
  messageId?: string;
  status: AlertStatus;
  resolvedBy?: string;
  resolvedAt?: Date;
  createdAt: Date;
}

export interface ActionLogDoc {
  _id?: string;
  alertId: string;
  action: ActionKind;
  discordUserId: string;
  discordUserTag: string;
  targetEmail: string;
  fileId: string;
  result: 'ok' | 'error';
  error?: string;
  at: Date;
}

// nedb is CommonJS and its typings declare `export default`, which TS (NodeNext)
// reads as `module.exports.default`. At runtime the default import IS the class.
type Datastore<T extends Record<string, any>> = nedb.default<T>;
const Datastore = nedb as unknown as new <T extends Record<string, any>>(
  options: { filename: string },
) => Datastore<T>;

const dataDir = resolve(env.DATA_DIR);
mkdirSync(dataDir, { recursive: true });

function store<T extends Record<string, any>>(name: string): Datastore<T> {
  return new Datastore<T>({ filename: join(dataDir, `${name}.db`) });
}

export const db = {
  state: store<StateDoc>('state'),
  seenEvents: store<SeenEventDoc>('seenEvents'),
  alerts: store<AlertDoc>('alerts'),
  actionLog: store<ActionLogDoc>('actionLog'),
};

const SIX_HOURS = 6 * 60 * 60 * 1000;

export async function openDb(): Promise<void> {
  for (const ds of Object.values(db)) {
    await ds.loadDatabaseAsync();
    ds.setAutocompactionInterval(SIX_HOURS);
  }
  await db.seenEvents.ensureIndexAsync({ fieldName: 'seenAt', expireAfterSeconds: 30 * 24 * 60 * 60 });
  await db.alerts.ensureIndexAsync({ fieldName: 'status' });
  await db.actionLog.ensureIndexAsync({ fieldName: 'alertId' });
}

// ---- state ----

export async function getCursor(): Promise<Date | null> {
  const doc = await db.state.findOneAsync({ _id: 'poller' });
  return doc ? new Date(doc.cursor) : null;
}

export async function setCursor(cursor: Date): Promise<void> {
  await db.state.updateAsync({ _id: 'poller' }, { _id: 'poller', cursor }, { upsert: true });
}

// ---- seen events ----

/** Returns true if this is the first time we've seen the event. */
export async function markSeen(eventKey: string): Promise<boolean> {
  try {
    await db.seenEvents.insertAsync({ _id: eventKey, seenAt: new Date() });
    return true;
  } catch (err: any) {
    if (err?.errorType === 'uniqueViolated') return false;
    throw err;
  }
}

export async function unmarkSeen(eventKey: string): Promise<void> {
  await db.seenEvents.removeAsync({ _id: eventKey }, {});
}

// ---- alerts ----

export async function createAlert(alert: Omit<AlertDoc, '_id' | 'status' | 'createdAt'>): Promise<AlertDoc> {
  return db.alerts.insertAsync({
    ...alert,
    _id: newId(),
    status: 'open',
    createdAt: new Date(),
  } as AlertDoc);
}

export async function getAlert(id: string): Promise<AlertDoc | null> {
  return db.alerts.findOneAsync({ _id: id });
}

export async function setAlertMessage(id: string, messageId: string): Promise<void> {
  await db.alerts.updateAsync({ _id: id }, { $set: { messageId } });
}

/**
 * Atomically move an alert from "open" to "pending". Only one caller wins,
 * so two people clicking at once can't both run an action.
 */
export async function claimAlert(id: string): Promise<boolean> {
  const { numAffected } = await db.alerts.updateAsync({ _id: id, status: 'open' }, { $set: { status: 'pending' } });
  return numAffected === 1;
}

export async function releaseAlert(id: string): Promise<void> {
  await db.alerts.updateAsync({ _id: id, status: 'pending' }, { $set: { status: 'open' } });
}

export async function resolveAlert(id: string, status: AlertStatus, resolvedBy: string): Promise<void> {
  await db.alerts.updateAsync({ _id: id }, { $set: { status, resolvedBy, resolvedAt: new Date() } });
}

/** Find an open alert for the same file + user so audits don't double-post. */
export async function findOpenAlert(fileId: string, targetEmail: string): Promise<AlertDoc | null> {
  return db.alerts.findOneAsync({ fileId, targetEmail, status: { $in: ['open', 'pending'] } });
}

/** Number of alerts still waiting for someone to act on them. */
export async function countOpenAlerts(): Promise<number> {
  return db.alerts.countAsync({ status: { $in: ['open', 'pending'] } });
}

// ---- action log ----

export async function logAction(entry: Omit<ActionLogDoc, '_id' | 'at'>): Promise<void> {
  await db.actionLog.insertAsync({ ...entry, at: new Date() });
}

function newId(): string {
  // Short, URL-safe, fits easily in a Discord custom_id.
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
