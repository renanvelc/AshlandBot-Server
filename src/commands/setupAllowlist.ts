import {
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { buildAllowlistPanelMessage } from "../utils/allowlistPanelView.js";

export const setupAllowlistCommand = {
  data: new SlashCommandBuilder()
    .setName("setupallowlist")
    .setDescription("Configura o painel de Allowlist do servidor")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({
        content: "❌ Você não possui permissão para usar este comando administrativo.",
        ephemeral: true,
      });
      return;
    }

    await interaction.reply(buildAllowlistPanelMessage());
  },
};
