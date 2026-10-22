import {
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { buildRulesMessage } from "../utils/rulesView.js";

export const setupRulesCommand = {
  data: new SlashCommandBuilder()
    .setName("setuprules")
    .setDescription("Envia o painel de regras do servidor.")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({ content: "❌ Você não possui permissão para usar este comando administrativo.", ephemeral: true });
      return;
    }

    const rulesUrl = process.env.GITBOOK_RULES_URL;
    const rulesChannelId = process.env.RULES_CHANNEL_ID;

    if (!rulesUrl) {
      await interaction.reply({ content: "❌ GITBOOK_RULES_URL não foi configurada no arquivo .env.", ephemeral: true });
      return;
    }

    if (!rulesChannelId) {
      await interaction.reply({ content: "❌ RULES_CHANNEL_ID não foi configurada no arquivo .env.", ephemeral: true });
      return;
    }

    try {
      const url = new URL(rulesUrl);

      if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new Error("Protocolo de URL inválido");
      }
    } catch {
      await interaction.reply({ content: "❌ GITBOOK_RULES_URL possui uma URL inválida.", ephemeral: true });
      return;
    }

    const rulesChannel = await interaction.guild.channels.fetch(rulesChannelId).catch(() => null);

    if (!rulesChannel || !rulesChannel.isTextBased()) {
      await interaction.reply({ content: "❌ O canal configurado em RULES_CHANNEL_ID não existe neste servidor ou não é compatível com mensagens de texto.", ephemeral: true });
      return;
    }

    if (!rulesChannel.permissionsFor(interaction.client.user)?.has(PermissionFlagsBits.SendMessages)) {
      await interaction.reply({ content: "❌ Não possuo permissão para enviar mensagens no canal configurado para as regras.", ephemeral: true });
      return;
    }

    await rulesChannel.send(buildRulesMessage(rulesUrl));

    await interaction.reply({ content: `✅ Mensagem de regras enviada com sucesso em ${rulesChannel}.`, ephemeral: true });
  },
};
