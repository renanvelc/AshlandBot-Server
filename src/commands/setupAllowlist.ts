import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from "discord.js";

export const setupAllowlistCommand = {
  data: new SlashCommandBuilder()
    .setName("setupallowlist")
    .setDescription("Configura o painel de Allowlist do servidor"),

  async execute(interaction: ChatInputCommandInteraction) {

    const embed = new EmbedBuilder()
      .setTitle("Sistema de Allowlist")
      .setDescription(
        "Bem-vindo ao sistema de Allowlist do servidor.\n\n" +
        "Para iniciar sua solicitação, clique no botão abaixo e siga todas as etapas solicitadas.\n\n" +
        "**Antes de começar:**\n" +
        "• Tenha atenção ao preencher seus dados.\n" +
        "• Responda todas as perguntas corretamente.\n" +
        "• Evite sair durante o processo.\n" +
        "• Leia atentamente cada instrução."
      )
      .setColor(0x8B0000)
      .setFooter({
        text: "Ashland Roleplay • Todos os direitos reservados",
      })
      .setTimestamp();

    const button = new ButtonBuilder()
      .setCustomId("allowlist_open")
      .setLabel("Iniciar Allowlist")
      .setEmoji("📋")
      .setStyle(ButtonStyle.Primary);

    const row =
      new ActionRowBuilder<ButtonBuilder>()
        .addComponents(button);

    await interaction.reply({
      embeds: [embed],
      components: [row],
    });
  },
};