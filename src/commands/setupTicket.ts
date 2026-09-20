import {
  ChatInputCommandInteraction,
  SlashCommandBuilder,
} from "discord.js";
import { buildTicketPanelMessage } from "../utils/ticketPanelView.js";

export const setupTicketCommand = {
  data: new SlashCommandBuilder()
    .setName("setup-ticket")
    .setDescription("Cria o painel de atendimento do AshlandBot."),

  async execute(interaction: ChatInputCommandInteraction) {
    await interaction.reply(buildTicketPanelMessage());
  },
};
