import {
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { buildAllowlistPanelMessage } from "../utils/allowlistPanelView.js";

export const sendAllowlistCommand = {
  data: new SlashCommandBuilder()
    .setName("send-allowlist")
    .setDescription("Envia o painel de Allowlist no canal configurado.")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({ content: "❌ Você não possui permissão para usar este comando administrativo.", ephemeral: true });
      return;
    }

    const allowlistPanelChannelId = process.env.ALLOWLIST_PANEL_CHANNEL_ID;

    if (!allowlistPanelChannelId) {
      await interaction.reply({ content: "❌ ALLOWLIST_PANEL_CHANNEL_ID não foi configurada no arquivo .env.", ephemeral: true });
      return;
    }

    const channel = await interaction.guild.channels.fetch(allowlistPanelChannelId).catch(() => null);

    if (!channel || !channel.isSendable()) {
      await interaction.reply({ content: "❌ O canal configurado para o painel de Allowlist não existe ou não é compatível com mensagens de texto.", ephemeral: true });
      return;
    }

    if (!channel.permissionsFor(interaction.client.user)?.has(PermissionFlagsBits.SendMessages)) {
      await interaction.reply({ content: "❌ Não possuo permissão para enviar mensagens no canal do painel de Allowlist.", ephemeral: true });
      return;
    }

    try {
      await channel.send(buildAllowlistPanelMessage());
      await interaction.reply({ content: `✅ Painel de Allowlist enviado com sucesso em ${channel}.`, ephemeral: true });
    } catch (error) {
      console.error("Não foi possível enviar o painel de Allowlist:", error);
      await interaction.reply({ content: "❌ Ocorreu um erro ao enviar o painel de Allowlist. Verifique as permissões do bot.", ephemeral: true });
    }
  },
};
