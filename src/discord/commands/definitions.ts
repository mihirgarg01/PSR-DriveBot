// Slash command definitions only, with no Google imports, so
// deploy-commands can run without Google credentials.
import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

export const auditCommand = new SlashCommandBuilder()
  .setName('audit')
  .setDescription('Scan the Shared Drives for external or unauthorized access')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

export const allCommands = [auditCommand];
