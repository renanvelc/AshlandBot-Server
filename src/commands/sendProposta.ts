import {
  ChatInputCommandInteraction,
  GuildMember,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { buildPropostaPanelMessage } from "../utils/propostaPanelView.js";
import { canManageTickets } from "../utils/staff.js";

export const sendPropostaCommand = {
  data: new SlashCommandBuilder()
    .setName("send-proposta")
    .setDescription("Envia a Central de Propostas no canal configurado."),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !canManageTickets(interaction.member as GuildMember)) {
      await interaction.reply({
        content: "❌ Apenas membros autorizados da Staff podem publicar a Central de Propostas.",
        ephemeral: true,
      });
      return;
    }

    const channelId = process.env.PROPOSTA_CHANNEL_ID;
    if (!channelId) {
      await interaction.reply({
        content: "❌ PROPOSTA_CHANNEL_ID não foi configurada no arquivo .env.",
        ephemeral: true,
      });
      return;
    }

    const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isSendable()) {
      await interaction.reply({
        content: "❌ O canal configurado em PROPOSTA_CHANNEL_ID não existe neste servidor ou não é compatível com envio de mensagens.",
        ephemeral: true,
      });
      return;
    }

    if (!channel.permissionsFor(interaction.client.user)?.has(PermissionFlagsBits.SendMessages)) {
      await interaction.reply({
        content: "❌ Não possuo permissão para enviar mensagens no canal da Central de Propostas.",
        ephemeral: true,
      });
      return;
    }

    try {
      await channel.send(buildPropostaPanelMessage());
      await interaction.reply({
        content: `✅ Central de Propostas enviada com sucesso em ${channel}.`,
        ephemeral: true,
      });
    } catch (error) {
      console.error("Não foi possível enviar a Central de Propostas:", error);
      await interaction.reply({
        content: "❌ Ocorreu um erro ao enviar a Central de Propostas. Verifique as permissões do bot.",
        ephemeral: true,
      });
    }
  },
};
