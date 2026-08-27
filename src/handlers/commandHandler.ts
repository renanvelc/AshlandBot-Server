import { ChatInputCommandInteraction, Collection } from "discord.js";

export async function handleCommand(
  interaction: ChatInputCommandInteraction,
  commands: Collection<string, (interaction: ChatInputCommandInteraction) => Promise<void>>
) {
  const command = commands.get(interaction.commandName);

  if (!command) {
    return;
  }

  await command(interaction);
}