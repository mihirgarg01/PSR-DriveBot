import type { Client } from 'discord.js';
import { config, driveName, isInternal } from './config.js';
import { createAlert, getCursor, markSeen, setCursor, unmarkSeen } from './db.js';
import { postAlert } from './discord/alert.js';
import { googleError } from './google/auth.js';
import { getFile } from './google/drive.js';
import { fetchShareEvents, isNewGrant, roleLabel, type ShareEvent } from './google/reports.js';

const HOUR = 60 * 60 * 1000;
/**
 * Drive audit events can show up in the Reports API well after they happen,
 * so every poll re-reads this window. seenEvents stops duplicate alerts.
 */
const LOOKBACK = 6 * HOUR;
/** After a long outage, don't go back further than this. */
const MAX_CATCHUP = 72 * HOUR;

let running = false;

export function startWatcher(client: Client): void {
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await poll(client);
    } catch (err) {
      const { status, message } = googleError(err);
      console.error(`[watcher] poll failed${status ? ` (${status})` : ''}: ${message}`);
    } finally {
      running = false;
    }
  };
  void tick();
  setInterval(tick, config.pollIntervalMinutes * 60 * 1000);
  console.log(`[watcher] polling every ${config.pollIntervalMinutes} min`);
}

async function poll(client: Client): Promise<void> {
  const now = new Date();
  const cursor = (await getCursor()) ?? now;
  const start = new Date(Math.max(cursor.getTime() - LOOKBACK, now.getTime() - MAX_CATCHUP));

  const events = await fetchShareEvents(start);
  let posted = 0;
  for (const ev of events) {
    if (!ev.targetEmail || isInternal(ev.targetEmail) || !isNewGrant(ev)) continue;

    const driveId = await resolveDriveId(ev);
    if (!driveId) continue; // not in one of our Shared Drives

    if (!(await markSeen(ev.key))) continue;
    try {
      const alert = await createAlert({
        source: 'watcher',
        driveId,
        driveName: driveName(driveId)!,
        fileId: ev.docId,
        fileName: ev.docTitle || ev.docId,
        fileUrl: fileUrl(ev, driveId),
        targetEmail: ev.targetEmail,
        targetType: 'user',
        actorEmail: ev.actorEmail,
        role: roleLabel(ev.newValue),
      });
      await postAlert(client, alert);
      posted++;
    } catch (err) {
      // Let the next poll retry this event.
      await unmarkSeen(ev.key);
      throw err;
    }
  }

  await setCursor(now);
  if (posted) console.log(`[watcher] posted ${posted} alert(s)`);
}

const configuredDrives = new Set(config.sharedDrives.map((d) => d.id));

async function resolveDriveId(ev: ShareEvent): Promise<string | null> {
  if (ev.sharedDriveId) return configuredDrives.has(ev.sharedDriveId) ? ev.sharedDriveId : null;
  if (configuredDrives.has(ev.docId)) return ev.docId;
  // Event didn't say which drive. Ask Drive directly.
  const file = await getFile(ev.docId).catch(() => null);
  return file?.driveId && configuredDrives.has(file.driveId) ? file.driveId : null;
}

function fileUrl(ev: ShareEvent, driveId: string): string {
  if (ev.docId === driveId) return `https://drive.google.com/drive/folders/${driveId}`;
  return `https://drive.google.com/open?id=${ev.docId}`;
}
