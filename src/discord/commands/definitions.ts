// Slash command definitions only, with no Google imports, so
// deploy-commands can run without Google credentials.
import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

export const auditCommand = new SlashCommandBuilder()
  .setName('audit')
  .setDescription('Scan the Shared Drives for external or unauthorized access')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

export const addCommand = new SlashCommandBuilder()
  .setName('add')
  .setDescription('Add an email to the drive groups')
  // No default permission, so members with a managerRoleIds role (but not
  // Manage Server) can see it. The handler checks canManage().
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) =>
    option.setName('email').setDescription('The email address of the user to add').setRequired(true),
  );

export const allCommands = [auditCommand, addCommand];
