import type { drive_v3 } from 'googleapis';
import { config } from '../config.js';
import { drive, googleError } from './auth.js';

export type Permission = drive_v3.Schema$Permission;

const PERMISSION_FIELDS =
  'nextPageToken, permissions(id,type,role,emailAddress,domain,displayName,deleted,' +
  'permissionDetails(permissionType,role,inherited,inheritedFrom))';

function isDriveRoot(fileId: string): boolean {
  return config.sharedDrives.some((d) => d.id === fileId);
}

export interface FileInfo {
  id: string;
  name: string;
  mimeType: string;
  url: string;
  driveId?: string;
}

export async function getFile(fileId: string): Promise<FileInfo | null> {
  if (isDriveRoot(fileId)) {
    const d = config.sharedDrives.find((x) => x.id === fileId)!;
    return {
      id: fileId,
      name: `${d.name} (entire Shared Drive)`,
      mimeType: 'application/vnd.google-apps.folder',
      url: `https://drive.google.com/drive/folders/${fileId}`,
      driveId: fileId,
    };
  }
  try {
    const res = await drive.files.get({
      fileId,
      supportsAllDrives: true,
      fields: 'id,name,mimeType,webViewLink,driveId',
    });
    return {
      id: res.data.id!,
      name: res.data.name ?? fileId,
      mimeType: res.data.mimeType ?? '',
      url: res.data.webViewLink ?? `https://drive.google.com/open?id=${fileId}`,
      driveId: res.data.driveId ?? undefined,
    };
  } catch (err) {
    if (googleError(err).status === 404) return null;
    throw err;
  }
}

export async function listPermissions(fileId: string): Promise<Permission[]> {
  const out: Permission[] = [];
  let pageToken: string | undefined;
  do {
    const res = await drive.permissions.list({
      fileId,
      supportsAllDrives: true,
      useDomainAdminAccess: isDriveRoot(fileId) || undefined,
      fields: PERMISSION_FIELDS,
      pageSize: 100,
      pageToken,
    });
    out.push(...(res.data.permissions ?? []));
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
  return out;
}

/**
 * True when the permission was set directly on this item rather than inherited
 * from a parent folder. Shared Drive items always carry permissionDetails;
 * if it's missing, treat it as direct.
 */
export function isDirect(p: Permission): boolean {
  if (!p.permissionDetails?.length) return true;
  return p.permissionDetails.some((d) => d.inherited === false);
}

export function inheritedFrom(p: Permission): string | undefined {
  return p.permissionDetails?.find((d) => d.inherited)?.inheritedFrom ?? undefined;
}

export type RevokeResult =
  | { kind: 'revoked' }
  | { kind: 'not_found' }
  | { kind: 'inherited'; fromId?: string; fromName?: string; fromUrl?: string };

/**
 * Remove the direct permission for `email` on `fileId`. If they only have
 * access through a parent folder, nothing is deleted and the parent is returned.
 */
export async function revokeAccess(fileId: string, email: string, permissionId?: string): Promise<RevokeResult> {
  const perms = await listPermissions(fileId);
  const target = email.toLowerCase();
  const perm = permissionId
    ? perms.find((p) => p.id === permissionId)
    : perms.find((p) => p.emailAddress?.toLowerCase() === target);
  if (!perm?.id) return { kind: 'not_found' };

  if (!isDirect(perm)) {
    const fromId = inheritedFrom(perm);
    const parent = fromId ? await getFile(fromId).catch(() => null) : null;
    return { kind: 'inherited', fromId, fromName: parent?.name, fromUrl: parent?.url };
  }

  try {
    await drive.permissions.delete({
      fileId,
      permissionId: perm.id,
      supportsAllDrives: true,
      useDomainAdminAccess: isDriveRoot(fileId) || undefined,
    });
  } catch (err) {
    if (googleError(err).status === 404) return { kind: 'not_found' };
    throw err;
  }
  return { kind: 'revoked' };
}

export interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  url: string;
  permissionIds: string[];
}

/** Walk every non-trashed item in a Shared Drive. */
export async function* walkDrive(driveId: string): AsyncGenerator<DriveItem> {
  let pageToken: string | undefined;
  do {
    const res = await drive.files.list({
      corpora: 'drive',
      driveId,
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
      q: 'trashed = false',
      pageSize: 1000,
      fields: 'nextPageToken, files(id,name,mimeType,webViewLink,permissionIds)',
      pageToken,
    });
    for (const f of res.data.files ?? []) {
      yield {
        id: f.id!,
        name: f.name ?? f.id!,
        mimeType: f.mimeType ?? '',
        url: f.webViewLink ?? `https://drive.google.com/open?id=${f.id}`,
        permissionIds: f.permissionIds ?? [],
      };
    }
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
}

export function isFolder(mimeType: string): boolean {
  return mimeType === 'application/vnd.google-apps.folder';
}
