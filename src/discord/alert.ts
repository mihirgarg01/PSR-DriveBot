import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type Client,
  type TextBasedChannel,
} from 'discord.js';
import { config } from '../config.js';
import { setAlertMessage, type ActionKind, type AlertDoc } from '../db.js';

const COLOR_OPEN = 0xe74c3c;
const COLOR_DONE = 0x2ecc71;
const COLOR_INFO = 0x95a5a6;

export function buttonId(action: ActionKind, alertId: string): string {
  return `act:${action}:${alertId}`;
}

export function parseButtonId(customId: string): { action: ActionKind; alertId: string } | null {
  const m = /^act:(revoke|general|temporary):([a-z0-9]+)$/.exec(customId);
  return m ? { action: m[1] as ActionKind, alertId: m[2] } : null;
}

export function buildAlertEmbed(alert: AlertDoc): EmbedBuilder {
  const title =
    alert.source === 'watcher' ? 'External user added to the drive' : 'Unauthorized access found by /audit';
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(COLOR_OPEN)
    .setTimestamp(alert.createdAt);

  if (alert.actorEmail) embed.addFields({ name: 'Person who added', value: alert.actorEmail });
  embed.addFields(
    { name: 'User details', value: alert.targetEmail },
    { name: 'Folder / file added', value: `[${escapeLink(alert.fileName)}](${alert.fileUrl})` },
    { name: 'Drive', value: alert.driveName, inline: true },
    { name: 'Role', value: alert.role, inline: true },
  );
  return embed;
}

export function buildAlertButtons(alert: AlertDoc): ActionRowBuilder<ButtonBuilder>[] {
  const row = new ActionRowBuilder<ButtonBuilder>();
  if (alert.targetType === 'user') {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(buttonId('general', alert._id))
        .setLabel(`Add to ${config.generalGroup.split('@')[0]}@`)
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(buttonId('temporary', alert._id))
        .setLabel(`Make temporary (${config.temporaryGroup.split('@')[0]}@)`)
        .setStyle(ButtonStyle.Success),
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId(buttonId('revoke', alert._id))
      .setLabel('Revoke access')
      .setStyle(ButtonStyle.Danger),
  );
  return [row];
}

/** Embed for a resolved alert: buttons removed, outcome appended. */
export function buildResolvedEmbed(alert: AlertDoc, outcome: string, ok = true): EmbedBuilder {
  return buildAlertEmbed(alert)
    .setColor(ok ? COLOR_DONE : COLOR_INFO)
    .addFields({ name: 'Resolution', value: outcome });
}

export async function getLogChannel(client: Client): Promise<TextBasedChannel & { send: Function }> {
  const channel = await client.channels.fetch(config.driveLogsChannelId);
  if (!channel || !channel.isTextBased() || !('send' in channel)) {
    throw new Error(`drive-logs channel ${config.driveLogsChannelId} not found or not a text channel`);
  }
  return channel as TextBasedChannel & { send: Function };
}

export async function postAlert(client: Client, alert: AlertDoc): Promise<void> {
  const channel = await getLogChannel(client);
  const msg = await channel.send({
    embeds: [buildAlertEmbed(alert)],
    components: buildAlertButtons(alert),
  });
  await setAlertMessage(alert._id, msg.id);
}

function escapeLink(text: string): string {
  return text.replace(/[\[\]]/g, '\\$&');
}
