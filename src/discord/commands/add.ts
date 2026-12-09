import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  MessageFlags,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { z } from 'zod';
import { config } from '../../config.js';
import { googleError } from '../../google/auth.js';
import { addToGroup } from '../../google/groups.js';
import { getLogChannel } from '../alert.js';
import { canManage } from '../permissions.js';

export { addCommand as data } from './definitions.js';

const CONFIRM_TIMEOUT_MS = 60_000;
const emailSchema = z.string().email();

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!canManage(interaction)) {
    await interaction.reply({
      content: "You don't have permission to add people. Please ask your lead or director to add you!",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const email = interaction.options.getString('email', true).trim().toLowerCase();
  if (!emailSchema.safeParse(email).success) {
    await interaction.reply({ content: `\`${email}\` isn't a valid email address.`, flags: MessageFlags.Ephemeral });
    return;
  }

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('add:yes').setLabel('Yes').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('add:no').setLabel('No').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('add:cancel').setLabel('Cancel').setStyle(ButtonStyle.Danger),
  );
  const prompt = await interaction.reply({
    content:
      `Has **${email}** completed safety training?\n` +
      `• **Yes** → add to **${config.generalGroup}**\n` +
      `• **No** → add to **${config.temporaryGroup}**`,
    components: [row],
    flags: MessageFlags.Ephemeral,
    withResponse: true,
  });

  let choice: string;
  try {
    const click = await prompt.resource!.message!.awaitMessageComponent({
      componentType: ComponentType.Button,
      filter: (i) => i.user.id === interaction.user.id,
      time: CONFIRM_TIMEOUT_MS,
    });
    choice = click.customId;
    await click.deferUpdate();
  } catch {
    await interaction.editReply({ content: 'Timed out. Nobody was added.', components: [] });
    return;
  }

  if (choice === 'add:cancel') {
    await interaction.editReply({ content: 'Cancelled. Nobody was added.', components: [] });
    return;
  }

  const didSafety = choice === 'add:yes';
  const group = didSafety ? config.generalGroup : config.temporaryGroup;
  await interaction.editReply({ content: `Adding **${email}** to **${group}**...`, components: [] });

  try {
    const added = await addToGroup(group, email);
    const result = added ? `Added **${email}** to **${group}**.` : `**${email}** is already in **${group}**.`;
    await interaction.editReply(result);
    await postLog(
      interaction,
      `➕ <@${interaction.user.id}> ran /add: ${result} Safety training: **${didSafety ? 'yes' : 'no'}**.`,
    );
  } catch (err) {
    const { message } = googleError(err);
    console.error(`[add] failed to add ${email} to ${group}:`, err);
    await interaction.editReply(`Couldn't add **${email}** to **${group}**: \`${message}\``);
  }
}

async function postLog(interaction: ChatInputCommandInteraction, content: string): Promise<void> {
  try {
    const channel = await getLogChannel(interaction.client);
    await channel.send({ content, allowedMentions: { parse: [] } });
  } catch (err) {
    console.error('[add] failed to post to drive-logs:', err);
  }
}
