// Sanity check for the Google setup. Proves domain-wide delegation works for
// all three APIs without touching Discord or changing anything.
//   npm run check-google
import { config } from '../config.js';
import { directory, googleError, reports } from '../google/auth.js';
import { listPermissions } from '../google/drive.js';

let ok = true;

async function check(label: string, fn: () => Promise<string>) {
  try {
    console.log(`✅ ${label}: ${await fn()}`);
  } catch (err) {
    ok = false;
    const { status, message } = googleError(err);
    console.log(`❌ ${label}: ${status ?? ''} ${message}`);
  }
}

console.log(`Impersonating ${config.impersonateUser}\n`);

for (const d of config.sharedDrives) {
  await check(`Drive "${d.name}"`, async () => {
    const perms = await listPermissions(d.id);
    return `${perms.length} member permission(s)`;
  });
}

await check('Reports API (last 10 sharing events)', async () => {
  const res = await reports.activities.list({
    userKey: 'all',
    applicationName: 'drive',
    eventName: 'change_user_access',
    maxResults: 10,
  });
  const items = res.data.items ?? [];
  for (const a of items) {
    const p = a.events?.[0]?.parameters ?? [];
    const get = (n: string) => p.find((x) => x.name === n)?.value ?? '';
    console.log(`   ${a.id?.time}  ${a.actor?.email} → ${get('target_user')}  "${get('doc_title')}"  drive=${get('shared_drive_id') || '-'}`);
  }
  return `${items.length} event(s)`;
});

await check(`Directory API (read ${config.generalGroup})`, async () => {
  const res = await directory.members.list({ groupKey: config.generalGroup, maxResults: 1 });
  return res.data.members ? 'can read members' : 'group readable (no members returned)';
});

process.exit(ok ? 0 : 1);
