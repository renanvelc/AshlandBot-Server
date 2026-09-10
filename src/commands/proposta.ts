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

export const propostaCommand = {
  data: new SlashCommandBuilder()
    .setName("proposta")
    .setDescription("Publica a Central de Propostas."),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !canManageTickets(interaction.member as GuildMember)) {
      await interaction.reply({ content: "❌ Apenas membros autorizados da Staff podem publicar a Central de Propostas.", ephemeral: true });
      return;
    }

    const channelId = process.env.PROPOSTA_CHANNEL_ID;

    if (!channelId) {
      await interaction.reply({ content: "❌ PROPOSTA_CHANNEL_ID não foi configurada no arquivo .env.", ephemeral: true });
      return;
    }

    const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);

    if (!channel || !channel.isTextBased()) {
      await interaction.reply({ content: "❌ O canal configurado em PROPOSTA_CHANNEL_ID não existe neste servidor ou não é compatível com mensagens de texto.", ephemeral: true });
      return;
    }

    if (!channel.permissionsFor(interaction.client.user)?.has(PermissionFlagsBits.SendMessages)) {
      await interaction.reply({ content: "❌ Não possuo permissão para enviar mensagens no canal da Central de Propostas.", ephemeral: true });
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle("Central de Propostas")
      .setDescription(
        "Deseja apresentar uma proposta para assumir ou desenvolver algo dentro do servidor?\n\n" +
        "Utilize este sistema para enviar sua proposta à Staff. As propostas podem envolver estabelecimentos, negócios ou outras situações relacionadas ao RP.\n\n" +
        "Preencha as informações solicitadas e aguarde a análise da equipe responsável.\n\n" +
        "## Antes de enviar uma proposta\n" +
        "• Apresente uma proposta clara e objetiva.\n" +
        "• Explique adequadamente o que deseja realizar dentro do RP.\n" +
        "• Evite enviar propostas sem informações suficientes para análise.\n" +
        "• Aguarde o atendimento da Staff após o envio.\n\n" +
        "Clique no botão abaixo para iniciar sua proposta."
      )
      .setColor(0x8B0000)
      .setFooter({ text: "Ashland Roleplay • Todos os direitos reservados" })
      .setTimestamp();

    const button = new ButtonBuilder()
      .setCustomId("proposta_open")
      .setLabel("Fazer Proposta")
      .setEmoji("📋")
      .setStyle(ButtonStyle.Primary);

    try {
      await channel.send({
        embeds: [embed],
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)],
      });
      await interaction.reply({ content: "✅ Central de Propostas enviada com sucesso.", ephemeral: true });
    } catch (error) {
      console.error("Não foi possível enviar a Central de Propostas:", error);
      await interaction.reply({ content: "❌ Ocorreu um erro ao enviar a Central de Propostas. Verifique as permissões do bot.", ephemeral: true });
    }
  },
};
