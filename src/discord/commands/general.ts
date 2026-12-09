import { EmbedBuilder, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { config } from '../../config.js';
import { countOpenAlerts, getCursor } from '../../db.js';
import { canManage } from '../permissions.js';
import { addCommand, auditCommand, helpCommand, infoCommand, pingCommand } from './definitions.js';

const startedAt = Date.now();

export const ping = {
  data: pingCommand,
  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const sent = Date.now();
    await interaction.reply({ content: '🏓 Pinging...', flags: MessageFlags.Ephemeral });
    const roundTrip = Date.now() - sent;
    const ws = interaction.client.ws.ping;
    await interaction.editReply(
      `🏓 Pong! Round trip **${roundTrip} ms** · gateway **${ws >= 0 ? `${ws} ms` : 'n/a'}**`,
    );
  },
};

export const info = {
  data: infoCommand,
  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const [openAlerts, cursor] = await Promise.all([countOpenAlerts(), getCursor()]);
    const startedSec = Math.floor(startedAt / 1000);

    const embed = new EmbedBuilder()
      .setTitle('PSR DriveBot')
      .setDescription(
        `Watches the PSR Shared Drives for files shared outside **@${config.domain}** ` +
          `and posts alerts in <#${config.driveLogsChannelId}>.`,
      )
      .setColor(0x3498db)
      .addFields(
        { name: 'Watched drives', value: config.sharedDrives.map((d) => `• ${d.name}`).join('\n') },
        { name: 'Poll interval', value: `${config.pollIntervalMinutes} min`, inline: true },
        {
          name: 'Last poll',
          value: cursor ? `<t:${Math.floor(cursor.getTime() / 1000)}:R>` : 'Not yet',
          inline: true,
        },
        { name: 'Open alerts', value: String(openAlerts), inline: true },
        { name: 'Up since', value: `<t:${startedSec}:f> (<t:${startedSec}:R>)`, inline: true },
        { name: 'Gateway latency', value: `${interaction.client.ws.ping} ms`, inline: true },
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};

const COMMANDS: { name: string; description: string; managersOnly?: boolean }[] = [
  { name: auditCommand.name, description: auditCommand.description, managersOnly: true },
  { name: `${addCommand.name} <email>`, description: addCommand.description, managersOnly: true },
  { name: infoCommand.name, description: infoCommand.description },
  { name: pingCommand.name, description: pingCommand.description },
  { name: helpCommand.name, description: helpCommand.description },
];

export const help = {
  data: helpCommand,
  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const isManager = canManage(interaction);
    const lines = COMMANDS.map(
      (c) => `**/${c.name}**${c.managersOnly ? ' 🔒' : ''}\n${c.description}`,
    );

    const embed = new EmbedBuilder()
      .setTitle('DriveBot commands')
      .setColor(0x3498db)
      .setDescription(lines.join('\n\n'))
      .setFooter({
        text: isManager
          ? '🔒 = leads/directors only. You have access to all commands.'
          : '🔒 = leads/directors only. Ask your lead or director if you need one of these.',
      });

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};
