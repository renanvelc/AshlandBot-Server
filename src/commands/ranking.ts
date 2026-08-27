import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder } from "discord.js";
import { ticketRankingStore } from "../data/ticketRanking.js";
import { hasConfiguredStaffRole } from "../utils/staff.js";

const DISPLAY_LIMIT = 20;
const QUERY_LIMIT = 100;

export const rankingCommand = {
  data: new SlashCommandBuilder()
    .setName("ranking")
    .setDescription("Exibe o ranking de tickets fechados pela Staff."),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild) {
      await interaction.reply({ content: "❌ Este comando só pode ser usado dentro do servidor.", ephemeral: true });
      return;
    }

    await interaction.deferReply();
    const ranking = ticketRankingStore.getRanking(interaction.guild.id, QUERY_LIMIT);
    const staffEntries: { name: string; closedTickets: number }[] = [];

    for (const entry of ranking) {
      const member = interaction.guild.members.cache.get(entry.staffUserId)
        ?? await interaction.guild.members.fetch(entry.staffUserId).catch(() => null);

      if (!member || !hasConfiguredStaffRole(member)) {
        continue;
      }

      staffEntries.push({ name: member.displayName, closedTickets: entry.closedTickets });

      if (staffEntries.length === DISPLAY_LIMIT) {
        break;
      }
    }

    const description = staffEntries.length
      ? staffEntries.map((entry, index) => `**${index + 1}.** ${entry.name} — **${entry.closedTickets}** ticket${entry.closedTickets === 1 ? "" : "s"}`).join("\n")
      : "Nenhum fechamento de ticket por membros da Staff foi registrado ainda.";

    const embed = new EmbedBuilder()
      .setTitle("🏆 Ranking da Staff")
      .setDescription(description)
      .setColor(0xFEE75C)
      .setFooter({ text: `Exibindo até ${DISPLAY_LIMIT} membros da Staff` })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  },
};
