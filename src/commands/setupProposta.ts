import {
  ChatInputCommandInteraction,
  GuildMember,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { buildPropostaPanelMessage } from "../utils/propostaPanelView.js";
import { canManageTickets } from "../utils/staff.js";

export const setupPropostaCommand = {
  data: new SlashCommandBuilder()
    .setName("setup-proposta")
    .setDescription("Envia uma prévia da Central de Propostas no canal atual."),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !canManageTickets(interaction.member as GuildMember)) {
      await interaction.reply({
        content: "❌ Apenas membros autorizados da Staff podem testar a Central de Propostas.",
        ephemeral: true,
      });
      return;
    }

    const channel = interaction.channel;
    if (!channel || channel.isDMBased() || !channel.isSendable()) {
      await interaction.reply({
        content: "❌ Este canal não é compatível com o envio da Central de Propostas.",
        ephemeral: true,
      });
      return;
    }

    if (!channel.permissionsFor(interaction.client.user)?.has(PermissionFlagsBits.SendMessages)) {
      await interaction.reply({
        content: "❌ Não possuo permissão para enviar a Central de Propostas neste canal.",
        ephemeral: true,
      });
      return;
    }

    try {
      await channel.send(buildPropostaPanelMessage());
      await interaction.reply({
        content: "✅ Prévia da Central de Propostas enviada neste canal.",
        ephemeral: true,
      });
    } catch (error) {
      console.error("Não foi possível enviar a prévia da Central de Propostas:", error);
      await interaction.reply({
        content: "❌ Ocorreu um erro ao enviar a prévia da Central de Propostas. Verifique as permissões do bot.",
        ephemeral: true,
      });
    }
  },
};
