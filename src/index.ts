import { Client, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import { config, env } from './config.js';
import { openDb } from './db.js';
import { getLogChannel } from './discord/alert.js';
import { handleButton } from './discord/buttons.js';
import * as addCommand from './discord/commands/add.js';
import * as auditCommand from './discord/commands/audit.js';
import { help, info, ping } from './discord/commands/general.js';
import { startWatcher } from './watcher.js';

await openDb();

const commands = new Map(
  [auditCommand, addCommand, ping, info, help].map((c) => [c.data.name, c.execute] as const),
);

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  console.log(`Logged in as ${c.user.tag}`);
  try {
    await getLogChannel(c);
  } catch (err) {
    console.error(`[startup] ${(err as Error).message}. Check driveLogsChannelId and the bot's channel access.`);
  }
  startWatcher(c);
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.guildId && interaction.guildId !== config.guildId) return;
    if (interaction.isChatInputCommand()) {
      await commands.get(interaction.commandName)?.(interaction);
    } else if (interaction.isButton()) {
      await handleButton(interaction);
    }
  } catch (err) {
    console.error('[interaction] unhandled error:', err);
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      await interaction
        .reply({ content: 'Something went wrong. Check the bot logs.', flags: MessageFlags.Ephemeral })
        .catch(() => {});
    }
  }
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    console.log(`Received ${signal}, shutting down`);
    await client.destroy();
    process.exit(0);
  });
}

await client.login(env.DISCORD_TOKEN);
