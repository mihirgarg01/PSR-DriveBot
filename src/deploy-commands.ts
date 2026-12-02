// Registers slash commands to the PSR server. Run after changing a command's definition:
//   npm run deploy-commands
import { REST, Routes } from 'discord.js';
import { config, env } from './config.js';
import { allCommands } from './discord/commands/definitions.js';

const commands = allCommands.map((c) => c.toJSON());
const rest = new REST().setToken(env.DISCORD_TOKEN);

await rest.put(Routes.applicationGuildCommands(env.DISCORD_CLIENT_ID, config.guildId), { body: commands });
console.log(`Registered ${commands.length} command(s) to guild ${config.guildId}: ${commands.map((c) => '/' + c.name).join(', ')}`);
