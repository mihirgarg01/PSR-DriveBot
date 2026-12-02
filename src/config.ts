import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

const snowflake = z.string().regex(/^\d{17,20}$/, 'must be a Discord ID (17-20 digits)');
const email = z.string().email().transform((s) => s.toLowerCase());

const ConfigSchema = z.object({
  guildId: snowflake,
  driveLogsChannelId: snowflake,
  domain: z.string().min(1).transform((s) => s.toLowerCase()),
  impersonateUser: email,
  sharedDrives: z
    .array(
      z.object({
        name: z.string().min(1),
        id: z
          .string()
          .regex(/^[A-Za-z0-9_-]{10,}$/, 'must be a Shared Drive ID')
          .refine((s) => s !== 'SHARED_DRIVE_ID', 'replace the placeholder with the real Shared Drive ID'),
      }),
    )
    .min(1)
    .refine((ds) => new Set(ds.map((d) => d.id)).size === ds.length, 'Shared Drive IDs must be unique'),
  allowedGroups: z.array(email),
  generalGroup: email,
  temporaryGroup: email,
  managerRoleIds: z.array(snowflake).default([]),
  pollIntervalMinutes: z.number().min(1).max(60).default(3),
});

const EnvSchema = z.object({
  DISCORD_TOKEN: z.string().min(1, 'DISCORD_TOKEN is required'),
  DISCORD_CLIENT_ID: snowflake,
  GOOGLE_KEY_FILE: z.string().default('secrets/service-account.json'),
  DATA_DIR: z.string().default('data'),
  CONFIG_FILE: z.string().default('config.json'),
});

export type Config = z.infer<typeof ConfigSchema>;
export type Env = z.infer<typeof EnvSchema>;

function fail(what: string, err: z.ZodError): never {
  const lines = err.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`);
  console.error(`Invalid ${what}:\n${lines.join('\n')}`);
  process.exit(1);
}

const envResult = EnvSchema.safeParse(process.env);
if (!envResult.success) fail('.env (see .env.template)', envResult.error);
export const env: Env = envResult.data;

const configPath = resolve(env.CONFIG_FILE);
let rawConfig: unknown;
try {
  rawConfig = JSON.parse(readFileSync(configPath, 'utf8'));
} catch (err) {
  console.error(`Could not read ${configPath}: ${(err as Error).message}`);
  process.exit(1);
}
const configResult = ConfigSchema.safeParse(rawConfig);
if (!configResult.success) fail(configPath, configResult.error);
export const config: Config = configResult.data;

export function driveName(driveId: string): string | undefined {
  return config.sharedDrives.find((d) => d.id === driveId)?.name;
}

export function isInternal(emailAddress: string): boolean {
  return emailAddress.toLowerCase().endsWith(`@${config.domain}`);
}
