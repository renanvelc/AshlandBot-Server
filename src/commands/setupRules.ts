import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  EmbedBuilder,
  GuildMember,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { canManageTickets } from "../utils/staff.js";

export const setupRulesCommand = {
  data: new SlashCommandBuilder()
    .setName("setuprules")
    .setDescription("Envia o painel de regras do servidor."),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !canManageTickets(interaction.member as GuildMember)) {
      await interaction.reply({ content: "❌ Apenas membros autorizados da Staff podem configurar as regras.", ephemeral: true });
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

    const embed = new EmbedBuilder()
      .setTitle("📜 REGRAS")
      .setDescription(
        "## 📖 LEIA ANTES DE JOGAR\n\n" +
        "Para garantir uma experiência organizada, justa e agradável para todos, pedimos que leia atentamente e siga todas as regras e diretrizes estabelecidas no servidor.\n\n" +
        "A violação de qualquer diretriz poderá resultar nas devidas sanções, de acordo com a gravidade da situação. Evite punições desnecessárias, respeite os demais membros e jogue limpo.\n\n" +
        "⚠️ **ATENÇÃO:** As regras podem sofrer alterações, atualizações ou complementações sempre que necessário. É responsabilidade de todos acompanhar eventuais mudanças e manter-se cientes das diretrizes vigentes.\n\n" +
        "Acesse o botão abaixo para consultar todas as regras."
      )
      .setColor(0x8B0000)
      .setFooter({ text: "Ashland Roleplay • Regras do Servidor" });

    const button = new ButtonBuilder()
      .setLabel("Ver regras")
      .setEmoji("↗️")
      .setStyle(ButtonStyle.Link)
      .setURL(rulesUrl);

    const rulesChannel = await interaction.guild.channels.fetch(rulesChannelId).catch(() => null);

    if (!rulesChannel || !rulesChannel.isTextBased()) {
      await interaction.reply({ content: "❌ O canal configurado em RULES_CHANNEL_ID não existe neste servidor ou não é compatível com mensagens de texto.", ephemeral: true });
      return;
    }

    if (!rulesChannel.permissionsFor(interaction.client.user)?.has(PermissionFlagsBits.SendMessages)) {
      await interaction.reply({ content: "❌ Não possuo permissão para enviar mensagens no canal configurado para as regras.", ephemeral: true });
      return;
    }

    await rulesChannel.send({
      embeds: [embed],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)],
    });

    await interaction.reply({ content: `✅ Mensagem de regras enviada com sucesso em ${rulesChannel}.`, ephemeral: true });
  },
};
