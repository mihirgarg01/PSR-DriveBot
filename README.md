# PSR DriveBot

A Discord bot that watches PSR's Shared Drives ("Purdue Solar Racing" and "Purdue Solar Racing - Leadership") for **external** (non-@purduesolar.org) emails getting access.

- **Live alerts.** Every few minutes the bot reads the Google Workspace Drive audit log. When someone shares a file or folder with an external email, it posts in `#drive-logs` who shared it, who got access, and which item. Each alert has buttons:
  - 🟢 **Add to general@**: adds the person to `general@purduesolar.org` and removes the direct share
  - 🟢 **Make temporary**: adds the person to `temporary@purduesolar.org` and removes the direct share
  - 🔴 **Revoke access**: removes the direct share
- **`/audit`** scans every item in both drives. It flags direct shares to external users, groups not in `allowedGroups`, "anyone with the link" shares, and other-domain shares. Each finding is posted with the same buttons, and a CSV is attached.

- **`/add email:<address>`** asks whether the person completed safety training. **Yes** adds them to `general@purduesolar.org`, **No** adds them to `temporary@purduesolar.org`. The result is posted to the drive-logs channel.

`/audit`, `/add` and the buttons work for anyone with **Manage Server** (or Administrator), or a role listed in `managerRoleIds`.

## Setup

### 1. Google (one time, needs a Workspace super admin)

1. Open https://console.cloud.google.com and create a project (e.g. `psr-drivebot`).
2. **APIs & Services → Library**: enable **Admin SDK API** and **Google Drive API**.
3. **IAM & Admin → Service Accounts → Create**, named e.g. `drivebot`. No roles needed. Open it, go to **Keys → Add key → JSON**, and save the file as `secrets/service-account.json` in this repo. It's gitignored, so never commit it.
4. On the service account's details page, copy its **Unique ID / Client ID** (a long number).
5. Open https://admin.google.com → **Security → Access and data control → API controls → Manage Domain Wide Delegation → Add new**. Paste the Client ID and these scopes (comma-separated):
   ```
   https://www.googleapis.com/auth/admin.reports.audit.readonly,https://www.googleapis.com/auth/drive,https://www.googleapis.com/auth/admin.directory.group.member
   ```
6. Choose the account the bot acts as and put it in `config.json` → `impersonateUser`. A dedicated `drivebot@purduesolar.org` is best. It needs:
   - admin rights over **Reports** and **Groups** (super admin is simplest)
   - **Manager** access on both Shared Drives
7. Get each Shared Drive's ID by opening the drive root in a browser. The URL is `https://drive.google.com/drive/folders/<THIS_PART>`. Put both IDs in `config.json`.

The setup can take a few minutes to propagate. Then run `npm run check-google`. It lists each drive's members, the latest sharing events, and checks group access, all without changing anything.

### 2. Discord

1. https://discord.com/developers/applications → your app.
2. **Bot** → Reset Token, and copy it into `.env` as `DISCORD_TOKEN`. **General Information** → copy the Application ID into `DISCORD_CLIENT_ID`.
3. **OAuth2 → URL Generator**: select scopes `bot` and `applications.commands`, and bot permissions **View Channels**, **Send Messages**, **Embed Links**, **Attach Files**, and **Read Message History**. Open the URL and add the bot to the PSR server.
4. Make sure the bot can see and post in `#drive-logs`.
5. Turn on Developer Mode (User Settings → Advanced), then right-click to copy the server ID → `guildId` and the `#drive-logs` channel ID → `driveLogsChannelId`.

### 3. Run

```bash
npm install
cp .env.template .env        # then fill it in
npm run check-google         # verify Google access
npm run deploy-commands      # register the slash commands (re-run only when commands change)
npm run dev                  # run with auto-reload
# production:
npm run build && npm start
```

## Config (`config.json`)

| key | meaning |
| --- | --- |
| `guildId` | PSR Discord server ID |
| `driveLogsChannelId` | channel where alerts go |
| `domain` | emails at this domain are not flagged |
| `impersonateUser` | Workspace account the bot acts as |
| `sharedDrives` | `{ name, id }` for each drive to watch |
| `allowedGroups` | groups allowed on the drives (used by `/audit`) |
| `generalGroup` / `temporaryGroup` | groups the green buttons add people to |
| `managerRoleIds` | extra Discord role IDs allowed to use `/audit` and buttons |
| `pollIntervalMinutes` | how often to read the audit log (default 3) |

`config.json` holds no secrets and is committed. Secrets live in `.env` and `secrets/`.

## How it works

- **Detection** uses the Admin SDK **Reports API** (`change_user_access` and `shared_drive_membership_change` Drive events). This is the only API that records *who* granted access. Google's audit log can lag, sometimes by minutes or longer, so each poll re-reads the last 6 hours and dedupes on the event ID. After downtime, the bot catches up as far as 72 hours back.
- **Revoke** uses the Drive API to find the person's direct permission on the item and delete it. If their access is *inherited* from a parent folder, the bot leaves the alert open and links the parent instead.
- **Group buttons** use the Directory API to add the person as a member. "Already a member" counts as success. Then they revoke the direct share.
- **`/audit`** lists the drive's members, then walks every file. It only fetches full permissions for items whose permission IDs include someone who isn't a drive-level member, which keeps big drives fast. Findings that already have an open alert aren't posted again. At most 25 new alerts are posted per run, and everything goes in the CSV.

### Data

The database is an embedded document store (`@seald-io/nedb`) that runs inside the bot process. There's nothing to install. Data lives in `data/` (gitignored):

| file | contents |
| --- | --- |
| `alerts.db` | every alert and its status (open / revoked / general / temporary) |
| `actionLog.db` | every button action: who, what, result |
| `seenEvents.db` | audit log events already processed (auto-expires after 30 days) |
| `state.db` | the poller's cursor |

Each file is newline-delimited JSON, so you can read it with `cat`. **Keep `data/` across deploys.** If it's deleted, buttons on old alerts stop working and the last 6 hours of events will alert again.

## Project layout

```
src/
  index.ts                 boot: DB, Discord client, watcher
  config.ts                loads + validates config.json and .env
  db.ts                    local database collections + helpers
  watcher.ts               poll loop: audit log → filter → alert
  audit.ts                 full-drive scan + CSV
  google/auth.ts           service account w/ domain-wide delegation
  google/reports.ts        reads Drive audit events
  google/drive.ts          permissions + file walking
  google/groups.ts         add member to a group
  discord/alert.ts         alert embed + buttons
  discord/buttons.ts       button click handling
  discord/permissions.ts   who may use /audit + buttons
  discord/commands/        slash command definitions + handlers
  deploy-commands.ts       registers slash commands
  scripts/check-google.ts  Google setup sanity check
```
