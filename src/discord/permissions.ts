import { PermissionFlagsBits, type Interaction } from 'discord.js';
import { config } from '../config.js';

/**
 * Who may run /audit and click alert buttons: anyone with Manage Server
 * (Administrator implies it) or one of the roles in config.managerRoleIds.
 */
export function canManage(interaction: Interaction): boolean {
  if (interaction.guildId !== config.guildId) return false;
  if (interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return true;

  const member = interaction.member;
  if (!member || config.managerRoleIds.length === 0) return false;
  const roleIds: string[] = Array.isArray(member.roles) ? member.roles : [...member.roles.cache.keys()];
  return roleIds.some((id) => config.managerRoleIds.includes(id));
}
