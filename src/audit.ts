import pLimit from 'p-limit';
import { config, isInternal } from './config.js';
import type { AlertDoc } from './db.js';
import { googleError } from './google/auth.js';
import { isDirect, listPermissions, walkDrive, type Permission } from './google/drive.js';

export interface Finding {
  driveId: string;
  driveName: string;
  fileId: string;
  fileName: string;
  fileUrl: string;
  permissionId: string;
  targetType: AlertDoc['targetType'];
  /** Email, "Anyone with the link", or "Everyone at <domain>". */
  target: string;
  role: string;
}

export interface DriveSummary {
  driveId: string;
  driveName: string;
  itemsScanned: number;
  itemsChecked: number;
  findings: Finding[];
  errors: string[];
}

export interface AuditProgress {
  driveName: string;
  itemsScanned: number;
  itemsChecked: number;
  findings: number;
}

const ROLE_LABELS: Record<string, string> = {
  reader: 'Viewer',
  commenter: 'Commenter',
  writer: 'Editor',
  fileOrganizer: 'Content manager',
  organizer: 'Manager',
  owner: 'Owner',
};

const allowedGroups = new Set(config.allowedGroups);

/** Returns why a permission breaks policy, or null if it's fine. */
export function classify(p: Permission): Pick<Finding, 'targetType' | 'target'> | null {
  const email = p.emailAddress?.toLowerCase() ?? '';
  switch (p.type) {
    case 'user':
      return email && !isInternal(email) ? { targetType: 'user', target: email } : null;
    case 'group':
      return email && !allowedGroups.has(email) ? { targetType: 'group', target: email } : null;
    case 'anyone':
      return { targetType: 'anyone', target: 'Anyone with the link' };
    case 'domain':
      return p.domain?.toLowerCase() !== config.domain
        ? { targetType: 'domain', target: `Everyone at ${p.domain}` }
        : null;
    default:
      return null;
  }
}

function toFindings(
  drive: { id: string; name: string },
  item: { id: string; name: string; url: string },
  perms: Permission[],
): Finding[] {
  const out: Finding[] = [];
  for (const p of perms) {
    if (!p.id || p.deleted || !isDirect(p)) continue;
    const bad = classify(p);
    if (!bad) continue;
    out.push({
      driveId: drive.id,
      driveName: drive.name,
      fileId: item.id,
      fileName: item.name,
      fileUrl: item.url,
      permissionId: p.id,
      role: ROLE_LABELS[p.role ?? ''] ?? p.role ?? 'Unknown',
      ...bad,
    });
  }
  return out;
}

/**
 * Scan every configured Shared Drive for direct shares that break policy.
 *
 * To avoid one permissions.list call per file (slow on a large drive), we
 * first collect the drive-level member permission IDs. Only items whose
 * permissionIds include something outside that set have extra shares and
 * need a closer look.
 */
export async function runAudit(onProgress?: (p: AuditProgress) => void): Promise<DriveSummary[]> {
  const limit = pLimit(8);
  const summaries: DriveSummary[] = [];

  for (const drive of config.sharedDrives) {
    const summary: DriveSummary = {
      driveId: drive.id,
      driveName: drive.name,
      itemsScanned: 0,
      itemsChecked: 0,
      findings: [],
      errors: [],
    };
    summaries.push(summary);
    const report = () =>
      onProgress?.({
        driveName: drive.name,
        itemsScanned: summary.itemsScanned,
        itemsChecked: summary.itemsChecked,
        findings: summary.findings.length,
      });

    // 1. Shared Drive members.
    let drivePerms: Permission[];
    try {
      drivePerms = await listPermissions(drive.id);
    } catch (err) {
      summary.errors.push(`Couldn't read members of the drive: ${googleError(err).message}`);
      continue;
    }
    const rootUrl = `https://drive.google.com/drive/folders/${drive.id}`;
    summary.findings.push(
      ...toFindings(drive, { id: drive.id, name: `${drive.name} (Shared Drive members)`, url: rootUrl }, drivePerms),
    );
    const memberIds = new Set(drivePerms.map((p) => p.id!).filter(Boolean));

    // 2. Every item. Only check the ones with extra permissions.
    const pending: Promise<void>[] = [];
    try {
      for await (const item of walkDrive(drive.id)) {
        summary.itemsScanned++;
        if (summary.itemsScanned % 500 === 0) report();
        if (!item.permissionIds.some((id) => !memberIds.has(id))) continue;

        pending.push(
          limit(async () => {
            try {
              const perms = await listPermissions(item.id);
              summary.itemsChecked++;
              summary.findings.push(...toFindings(drive, item, perms));
            } catch (err) {
              summary.errors.push(`${item.name}: ${googleError(err).message}`);
            }
          }),
        );
      }
    } catch (err) {
      summary.errors.push(`Stopped listing files early: ${googleError(err).message}`);
    }
    await Promise.all(pending);
    report();
  }

  return summaries;
}

export function findingsCsv(summaries: DriveSummary[]): string {
  const rows = [['drive', 'item', 'url', 'who', 'type', 'role']];
  for (const s of summaries) {
    for (const f of s.findings) rows.push([f.driveName, f.fileName, f.fileUrl, f.target, f.targetType, f.role]);
  }
  return rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n') + '\n';
}
