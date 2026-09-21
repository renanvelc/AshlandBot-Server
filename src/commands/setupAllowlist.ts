import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
} from "discord.js";
import { buildAllowlistPanelMessage } from "../utils/allowlistPanelView.js";

export const setupAllowlistCommand = {
  data: new SlashCommandBuilder()
    .setName("setupallowlist")
    .setDescription("Configura o painel de Allowlist do servidor"),

  async execute(interaction: ChatInputCommandInteraction) {
    await interaction.reply(buildAllowlistPanelMessage());
  },
};
