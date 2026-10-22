import {
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { buildTicketPanelMessage } from "../utils/ticketPanelView.js";

export const setupTicketCommand = {
  data: new SlashCommandBuilder()
    .setName("setup-ticket")
    .setDescription("Cria o painel de atendimento do AshlandBot.")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({
        content: "❌ Você não possui permissão para usar este comando administrativo.",
        ephemeral: true,
      });
      return;
    }

    await interaction.reply(buildTicketPanelMessage());
  },
};
