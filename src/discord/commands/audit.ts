import {
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { findingsCsv, runAudit, type AuditProgress, type Finding } from '../../audit.js';
import { createAlert, findOpenAlert } from '../../db.js';
import { postAlert } from '../alert.js';
import { canManage } from '../permissions.js';

/** Most alerts to post per audit. The rest go in the CSV. */
const MAX_ALERTS = 25;
const PROGRESS_EVERY_MS = 5000;

export { auditCommand as data } from './definitions.js';

let auditRunning = false;

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!canManage(interaction)) {
    await interaction.reply({ content: "You don't have permission to run an audit.", flags: MessageFlags.Ephemeral });
    return;
  }
  if (auditRunning) {
    await interaction.reply({ content: 'An audit is already running. Try again when it finishes.', flags: MessageFlags.Ephemeral });
    return;
  }

  auditRunning = true;
  const started = Date.now();
  await interaction.deferReply();

  try {
    let lastUpdate = 0;
    const onProgress = (p: AuditProgress) => {
      if (Date.now() - lastUpdate < PROGRESS_EVERY_MS) return;
      lastUpdate = Date.now();
      interaction
        .editReply(
          `🔎 Auditing **${p.driveName}**... ${p.itemsScanned.toLocaleString()} items scanned, ` +
            `${p.itemsChecked.toLocaleString()} with extra shares checked, ${p.findings} problem(s) so far.`,
        )
        .catch(() => {});
    };

    const summaries = await runAudit(onProgress);
    const all: Finding[] = summaries.flatMap((s) => s.findings);

    // Post alerts for findings that don't already have an open one.
    let posted = 0;
    let alreadyOpen = 0;
    for (const f of all) {
      if (await findOpenAlert(f.fileId, f.target)) {
        alreadyOpen++;
        continue;
      }
      if (posted >= MAX_ALERTS) continue;
      const alert = await createAlert({
        source: 'audit',
        driveId: f.driveId,
        driveName: f.driveName,
        fileId: f.fileId,
        fileName: f.fileName,
        fileUrl: f.fileUrl,
        targetEmail: f.target,
        targetType: f.targetType,
        permissionId: f.permissionId,
        role: f.role,
      });
      await postAlert(interaction.client, alert);
      posted++;
    }

    const minutes = ((Date.now() - started) / 60000).toFixed(1);
    const embed = new EmbedBuilder()
      .setTitle(all.length ? `Audit found ${all.length} problem(s)` : 'Audit clean ✅')
      .setColor(all.length ? 0xe67e22 : 0x2ecc71)
      .setFooter({ text: `Took ${minutes} min · run by ${interaction.user.tag}` })
      .setTimestamp();
    for (const s of summaries) {
      const lines = [
        `${s.itemsScanned.toLocaleString()} items scanned`,
        `**${s.findings.length}** problem(s)`,
      ];
      if (s.errors.length) lines.push(`⚠️ ${s.errors.length} error(s): ${truncate(s.errors.slice(0, 3).join('; '), 300)}`);
      embed.addFields({ name: s.driveName, value: lines.join('\n') });
    }
    if (all.length) {
      const notes = [`Posted **${posted}** new alert(s) with action buttons.`];
      if (alreadyOpen) notes.push(`${alreadyOpen} already had an open alert.`);
      const skipped = all.length - posted - alreadyOpen;
      if (skipped > 0) notes.push(`${skipped} more are only in the attached CSV. Resolve some and run /audit again.`);
      embed.setDescription(notes.join(' '));
    }

    const files = all.length
      ? [new AttachmentBuilder(Buffer.from(findingsCsv(summaries)), { name: 'audit-findings.csv' })]
      : [];
    await interaction.editReply({ content: '', embeds: [embed], files });
  } catch (err) {
    console.error('[audit] failed:', err);
    await interaction.editReply(`Audit failed: \`${(err as Error).message}\``).catch(() => {});
  } finally {
    auditRunning = false;
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
