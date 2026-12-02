import { google } from 'googleapis';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config, env } from '../config.js';

const SCOPES = [
  'https://www.googleapis.com/auth/admin.reports.audit.readonly',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/admin.directory.group.member',
];

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
}

function loadKey(): ServiceAccountKey {
  const path = resolve(env.GOOGLE_KEY_FILE);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    console.error(`Could not read Google service account key at ${path}: ${(err as Error).message}`);
    process.exit(1);
  }
}

const key = loadKey();

/**
 * Service account using domain-wide delegation. Every request runs as
 * config.impersonateUser, so that user needs admin rights over Reports,
 * Groups, and manager access on the Shared Drives.
 */
export const auth = new google.auth.JWT({
  email: key.client_email,
  key: key.private_key,
  scopes: SCOPES,
  subject: config.impersonateUser,
});

export const drive = google.drive({ version: 'v3', auth });
export const reports = google.admin({ version: 'reports_v1', auth });
export const directory = google.admin({ version: 'directory_v1', auth });

/** Pull a readable message and HTTP status out of a googleapis error. */
export function googleError(err: unknown): { status?: number; message: string } {
  const e = err as any;
  const status: number | undefined = e?.code ?? e?.response?.status;
  const message: string =
    e?.errors?.[0]?.message ?? e?.response?.data?.error?.message ?? e?.message ?? String(err);
  return { status: typeof status === 'number' ? status : undefined, message };
}
