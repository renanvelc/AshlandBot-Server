import {
  ActionRowBuilder,
  ChatInputCommandInteraction,
  EmbedBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} from "discord.js";

export function createTicketTypeMenuRow() {
  const menu = new StringSelectMenuBuilder()
    .setCustomId("ticket_type")
    .setPlaceholder("Selecione o tipo de atendimento")
    .addOptions(
      new StringSelectMenuOptionBuilder().setLabel("Suporte").setDescription("Precisa de ajuda com algum problema?").setEmoji("🛠️").setValue("suporte"),
      new StringSelectMenuOptionBuilder().setLabel("Denúncia").setDescription("Realizar uma denúncia").setEmoji("🚨").setValue("denuncia"),
      new StringSelectMenuOptionBuilder().setLabel("Bugs").setDescription("Reportar um bug ou problema técnico").setEmoji("⚙️").setValue("bugs"),
      new StringSelectMenuOptionBuilder().setLabel("Eventos").setDescription("Dúvidas, sugestões ou informações sobre eventos").setEmoji("🎉").setValue("eventos"),
      new StringSelectMenuOptionBuilder().setLabel("Creators").setDescription("Atendimento relacionado a criadores de conteúdo").setEmoji("🎥").setValue("creators"),
      new StringSelectMenuOptionBuilder().setLabel("Lore").setDescription("Dúvidas ou assuntos relacionados à lore do servidor").setEmoji("📖").setValue("lore"),
      new StringSelectMenuOptionBuilder().setLabel("Financeiro").setDescription("Assuntos financeiros do servidor").setEmoji("💰").setValue("financeiro"),
      new StringSelectMenuOptionBuilder().setLabel("Doações").setDescription("Dúvidas ou assuntos relacionados a doações").setEmoji("💎").setValue("doacoes"),
    );

  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

export const setupTicketCommand = {
  data: new SlashCommandBuilder()
    .setName("setup-ticket")
    .setDescription("Cria o painel de atendimento do AshlandBot."),

  async execute(interaction: ChatInputCommandInteraction) {
    const ticketEmbed = new EmbedBuilder()
      .setTitle("Central de Atendimento")
      .setDescription(
        "Bem-vindo à **Central de Atendimento do Ashland RP**.\n\n" +
        "Precisa de ajuda ou deseja entrar em contato com nossa equipe?\n\n" +
        "Selecione abaixo o **tipo de atendimento** que melhor corresponde à sua necessidade."
      )
      .setColor(0x8B0000)
      .setFooter({ text: "Ashland Roleplay • Todos os direitos reservados" })
      .setTimestamp();

    await interaction.reply({
      embeds: [ticketEmbed],
      components: [createTicketTypeMenuRow()],
    });
  },
};
