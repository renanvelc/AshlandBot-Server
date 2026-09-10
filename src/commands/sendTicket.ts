import {
  ChatInputCommandInteraction,
  EmbedBuilder,
  GuildMember,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { createTicketTypeMenuRow } from "./setupTicket.js";
import { canManageTickets } from "../utils/staff.js";

export const sendTicketCommand = {
  data: new SlashCommandBuilder()
    .setName("send-ticket")
    .setDescription("Envia a Central de Atendimento no canal configurado."),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !canManageTickets(interaction.member as GuildMember)) {
      await interaction.reply({ content: "❌ Apenas membros autorizados da Staff podem enviar a Central de Atendimento.", ephemeral: true });
      return;
    }

    const ticketPanelChannelId = process.env.TICKET_PANEL_CHANNEL_ID;

    if (!ticketPanelChannelId) {
      await interaction.reply({ content: "❌ TICKET_PANEL_CHANNEL_ID não foi configurada no arquivo .env.", ephemeral: true });
      return;
    }

    const channel = await interaction.guild.channels.fetch(ticketPanelChannelId).catch(() => null);

    if (!channel || !channel.isTextBased()) {
      await interaction.reply({ content: "❌ O canal configurado para a Central de Atendimento não existe ou não é compatível com mensagens de texto.", ephemeral: true });
      return;
    }

    if (!channel.permissionsFor(interaction.client.user)?.has(PermissionFlagsBits.SendMessages)) {
      await interaction.reply({ content: "❌ Não possuo permissão para enviar mensagens no canal da Central de Atendimento.", ephemeral: true });
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle("Central de Atendimento")
      .setDescription(
        "Precisa de ajuda ou deseja entrar em contato com a equipe responsável?\n\n" +
        "Utilize nosso sistema de atendimento para entrar em contato com a Staff de forma organizada e privada.\n\n" +
        "## Antes de abrir um atendimento\n" +
        "• Verifique as regras e informações disponíveis no servidor.\n" +
        "• Abra um ticket apenas quando realmente precisar de atendimento da Staff.\n" +
        "• Evite abrir múltiplos tickets para o mesmo assunto.\n" +
        "• Explique sua situação de forma clara e objetiva.\n" +
        "• Mantenha o respeito durante todo o atendimento.\n\n" +

        "Selecione uma opção abaixo para iniciar seu atendimento."
      )
      .setColor(0x8B0000)
      .setFooter({ text: "Ashland Roleplay • Central de Atendimento" })
      .setTimestamp();

    try {
      await channel.send({ embeds: [embed], components: [createTicketTypeMenuRow()] });
      await interaction.reply({ content: `✅ Central de Atendimento enviada com sucesso em ${channel}.`, ephemeral: true });
    } catch (error) {
      console.error("Não foi possível enviar a Central de Atendimento:", error);
      await interaction.reply({ content: "❌ Ocorreu um erro ao enviar a Central de Atendimento. Verifique as permissões do bot.", ephemeral: true });
    }
  },
};
