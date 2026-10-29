import {
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { buildTicketPanelMessage } from "../utils/ticketPanelView.js";

export const sendTicketCommand = {
  data: new SlashCommandBuilder()
    .setName("send-ticket")
    .setDescription("Envia a Central de Atendimento no canal configurado.")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({ content: "❌ Você não possui permissão para usar este comando administrativo.", ephemeral: true });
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

    try {
      const existingPanelMessageId = process.env.TICKET_PANEL_MESSAGE_ID?.trim();
      if (existingPanelMessageId) {
        const existingPanel = await channel.messages.fetch(existingPanelMessageId).catch(() => null);
        if (!existingPanel) {
          await interaction.reply({
            content:
              "❌ A mensagem configurada em TICKET_PANEL_MESSAGE_ID não foi encontrada. " +
              "Confira o canal e o ID; nenhuma nova mensagem foi publicada.",
            ephemeral: true,
          });
          return;
        }
        if (existingPanel.author.id !== interaction.client.user.id) {
          await interaction.reply({
            content:
              "❌ A mensagem configurada não pertence a este bot e não pode ser atualizada. " +
              "Nenhuma nova mensagem foi publicada.",
            ephemeral: true,
          });
          return;
        }
        await existingPanel.edit(buildTicketPanelMessage());
        await interaction.reply({
          content: `✅ Central de Atendimento atualizada sem criar outra mensagem em ${channel}.`,
          ephemeral: true,
        });
        return;
      }

      await channel.send(buildTicketPanelMessage());
      await interaction.reply({
        content:
          `✅ Central de Atendimento enviada com sucesso em ${channel}. ` +
          "Configure TICKET_PANEL_MESSAGE_ID com o ID da mensagem para que futuras execuções a atualizem sem duplicação.",
        ephemeral: true,
      });
    } catch (error) {
      console.error("Não foi possível enviar a Central de Atendimento:", error);
      await interaction.reply({ content: "❌ Ocorreu um erro ao enviar a Central de Atendimento. Verifique as permissões do bot.", ephemeral: true });
    }
  },
};
