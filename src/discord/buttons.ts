import { MessageFlags, type ButtonInteraction } from 'discord.js';
import { config } from '../config.js';
import {
  claimAlert,
  getAlert,
  logAction,
  releaseAlert,
  resolveAlert,
  type ActionKind,
  type AlertDoc,
  type AlertStatus,
} from '../db.js';
import { googleError } from '../google/auth.js';
import { revokeAccess, type RevokeResult } from '../google/drive.js';
import { addToGroup } from '../google/groups.js';
import { buildResolvedEmbed, parseButtonId } from './alert.js';
import { canManage } from './permissions.js';

const STATUS_FOR: Record<ActionKind, AlertStatus> = {
  revoke: 'revoked',
  general: 'general',
  temporary: 'temporary',
};

export async function handleButton(interaction: ButtonInteraction): Promise<void> {
  const parsed = parseButtonId(interaction.customId);
  if (!parsed) return;
  const { action, alertId } = parsed;

  if (!canManage(interaction)) {
    await interaction.reply({
      content: "You don't have permission to do that. You need **Manage Server** or a drive-manager role.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const alert = await getAlert(alertId);
  if (!alert) {
    await interaction.reply({ content: 'This alert no longer exists in the database.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (action !== 'revoke' && alert.targetType !== 'user') {
    await interaction.reply({ content: 'Only individual users can be added to a group.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (!(await claimAlert(alertId))) {
    await interaction.reply({
      content: `Someone already handled this (status: **${alert.status}**).`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferUpdate();
  const who = `<@${interaction.user.id}>`;
  const when = `<t:${Math.floor(Date.now() / 1000)}:f>`;

  try {
    let groupNote = '';
    if (action !== 'revoke') {
      const group = action === 'general' ? config.generalGroup : config.temporaryGroup;
      const added = await addToGroup(group, alert.targetEmail);
      groupNote = added ? `Added to **${group}**. ` : `Already in **${group}**. `;
    }

    const result = await revokeAccess(alert.fileId, alert.targetEmail, alert.permissionId);

    if (result.kind === 'inherited' && action === 'revoke') {
      // Nothing changed. Leave the alert open so someone can fix the parent.
      await releaseAlert(alertId);
      await interaction.followUp({ content: inheritedMessage(alert, result), flags: MessageFlags.Ephemeral });
      await log(interaction, alert, action, 'error', 'permission is inherited from a parent folder');
      return;
    }

    const outcome = groupNote + revokeOutcome(alert, result) + `\nBy ${who} at ${when}`;
    await resolveAlert(alertId, STATUS_FOR[action], interaction.user.id);
    await interaction.message.edit({ embeds: [buildResolvedEmbed(alert, outcome)], components: [] });
    await log(interaction, alert, action, 'ok');
  } catch (err) {
    const { message } = googleError(err);
    console.error(`[buttons] ${action} failed for alert ${alertId}:`, err);
    await releaseAlert(alertId);
    await log(interaction, alert, action, 'error', message);
    await interaction.followUp({
      content: `Something went wrong: \`${message}\`. Nothing was marked resolved, so you can try again.`,
      flags: MessageFlags.Ephemeral,
    });
  }
}

function revokeOutcome(alert: AlertDoc, result: RevokeResult): string {
  switch (result.kind) {
    case 'revoked':
      return `Removed direct access for **${alert.targetEmail}**.`;
    case 'not_found':
      return `**${alert.targetEmail}** no longer had direct access (already removed).`;
    case 'inherited':
      return (
        `Direct share not removed: their access comes from parent folder ` +
        (result.fromUrl ? `[${result.fromName ?? result.fromId}](${result.fromUrl})` : `\`${result.fromId}\``) +
        '. Remove it there.'
      );
  }
}

function inheritedMessage(alert: AlertDoc, result: Extract<RevokeResult, { kind: 'inherited' }>): string {
  const parent = result.fromUrl ? `[${result.fromName ?? result.fromId}](${result.fromUrl})` : `\`${result.fromId}\``;
  return (
    `**${alert.targetEmail}** doesn't have a direct share on this item. Their access is inherited from ${parent}. ` +
    `Remove them from that folder (or wait for its own alert / run /audit). The alert stays open.`
  );
}

async function log(
  interaction: ButtonInteraction,
  alert: AlertDoc,
  action: ActionKind,
  result: 'ok' | 'error',
  error?: string,
): Promise<void> {
  try {
    await logAction({
      alertId: alert._id,
      action,
      discordUserId: interaction.user.id,
      discordUserTag: interaction.user.tag,
      targetEmail: alert.targetEmail,
      fileId: alert.fileId,
      result,
      error,
    });
  } catch (err) {
    console.error('[buttons] failed to write action log:', err);
  }
}
