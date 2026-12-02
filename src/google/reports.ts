import type { admin_reports_v1 } from 'googleapis';
import { reports } from './auth.js';

/** Drive audit events that mean "someone was given access". */
const WATCHED_EVENTS = ['change_user_access', 'shared_drive_membership_change'] as const;

export interface ShareEvent {
  /** Stable key for dedupe. */
  key: string;
  time: Date;
  eventName: string;
  actorEmail: string;
  targetEmail: string;
  docId: string;
  docTitle: string;
  docType: string;
  sharedDriveId: string;
  oldValue: string[];
  newValue: string[];
}

type ActivityEvent = NonNullable<admin_reports_v1.Schema$Activity['events']>[number];
type Param = NonNullable<ActivityEvent['parameters']>[number];

function paramValues(params: Param[] | undefined, name: string): string[] {
  const p = params?.find((x) => x.name === name);
  if (!p) return [];
  if (p.multiValue) return p.multiValue;
  if (p.value != null) return [p.value];
  if (p.boolValue != null) return [String(p.boolValue)];
  return [];
}

function param(params: Param[] | undefined, name: string): string {
  return paramValues(params, name)[0] ?? '';
}

/** Fetch watched Drive audit events since `start` (inclusive). */
export async function fetchShareEvents(start: Date): Promise<ShareEvent[]> {
  const out: ShareEvent[] = [];
  for (const eventName of WATCHED_EVENTS) {
    let pageToken: string | undefined;
    do {
      const res = await reports.activities.list({
        userKey: 'all',
        applicationName: 'drive',
        eventName,
        startTime: start.toISOString(),
        maxResults: 1000,
        pageToken,
      });
      for (const activity of res.data.items ?? []) {
        const time = new Date(activity.id?.time ?? Date.now());
        const actorEmail = (activity.actor?.email ?? 'unknown').toLowerCase();
        const qualifier = activity.id?.uniqueQualifier ?? '';
        for (const ev of activity.events ?? []) {
          if (ev.name !== eventName) continue;
          const p = ev.parameters as Param[] | undefined;
          const targetEmail = param(p, 'target_user').toLowerCase();
          const docId = param(p, 'doc_id') || param(p, 'shared_drive_id');
          const sharedDriveId = param(p, 'shared_drive_id');
          out.push({
            key: [qualifier, time.toISOString(), eventName, docId, targetEmail].join('|'),
            time,
            eventName,
            actorEmail,
            targetEmail,
            docId,
            docTitle: param(p, 'doc_title'),
            docType: param(p, 'doc_type'),
            sharedDriveId,
            oldValue: paramValues(p, 'old_value'),
            newValue: paramValues(p, 'new_value'),
          });
        }
      }
      pageToken = res.data.nextPageToken ?? undefined;
    } while (pageToken);
  }
  // Oldest first so alerts post in the order things happened.
  return out.sort((a, b) => a.time.getTime() - b.time.getTime());
}

const NO_ACCESS = new Set(['', 'none', 'can_not_access']);

/** True when the event grants access the user didn't have before. */
export function isNewGrant(ev: ShareEvent): boolean {
  const hadAccess = ev.oldValue.some((v) => !NO_ACCESS.has(v));
  const hasAccess = ev.newValue.some((v) => !NO_ACCESS.has(v));
  return hasAccess && !hadAccess;
}

const ROLE_LABELS: Record<string, string> = {
  can_view: 'Viewer',
  can_comment: 'Commenter',
  can_edit: 'Editor',
  owner: 'Owner',
  organizer: 'Manager',
  file_organizer: 'Content manager',
  writer: 'Contributor',
  commenter: 'Commenter',
  reader: 'Viewer',
};

export function roleLabel(values: string[]): string {
  const v = values.find((x) => !NO_ACCESS.has(x));
  if (!v) return 'Unknown';
  return ROLE_LABELS[v] ?? v;
}
