import { generateTicketTranscript } from "./ticketTranscript.js";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  TextChannel,
} from "discord.js";
import { canManageTickets } from "../utils/staff.js";
import { allowlistStore } from "../data/allowlistStore.js";
import { ticketRankingStore } from "../data/ticketRanking.js";

function getTicketType(channel: TextChannel): string {
  return channel.name.split("-")[0] || "ticket";
}

export async function requestCloseTicket(interaction: any) {

  if (!interaction.guild || !interaction.channel) {
    return;
  }

  const member = interaction.member;

  const isAdmin = canManageTickets(member);

  if (!isAdmin) {
    await interaction.reply({
      content: "❌ Apenas a equipe administrativa pode fechar tickets.",
      ephemeral: true,
    });

    return;
  }

  const confirmButton = new ButtonBuilder()
    .setCustomId("ticket_close_confirm")
    .setLabel("Confirmar fechamento")
    .setEmoji("✅")
    .setStyle(ButtonStyle.Danger);

  const cancelButton = new ButtonBuilder()
    .setCustomId("ticket_close_cancel")
    .setLabel("Cancelar")
    .setEmoji("❌")
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder<ButtonBuilder>()
    .addComponents(confirmButton, cancelButton);

  await interaction.reply({
    content:
      "⚠️ **Tem certeza que deseja fechar este ticket?**\n\n" +
      "Após a confirmação, o canal será encerrado.",
    components: [row],
  });
}

export async function confirmCloseTicket(interaction: any) {

  if (!interaction.guild || !interaction.channel) {
    return;
  }

  const member = interaction.member;

  const isAdmin = canManageTickets(member);

  if (!isAdmin) {
    await interaction.reply({
      content: "❌ Apenas a equipe administrativa pode fechar tickets.",
      ephemeral: true,
    });

    return;
  }

  const channel = interaction.channel as TextChannel;

  await interaction.update({
    content: "🗑️ Fechando ticket...",
    components: [],
  });

try {

  await generateTicketTranscript(channel);

  ticketRankingStore.recordClosure({
    ticketChannelId: channel.id,
    guildId: interaction.guild.id,
    staffUserId: interaction.user.id,
    ticketType: getTicketType(channel),
    ticketCreatedAt: channel.createdAt?.toISOString() ?? null,
  });


  setTimeout(async () => {

    try {

      await channel.delete();
      allowlistStore.markClosed(channel.id);

    } catch (error) {

      console.error(
        "❌ Erro ao apagar ticket:",
        error
      );

    }

  }, 2000);

} catch (error) {

  console.error(
    "❌ Erro ao gerar transcript:",
    error
  );

  await interaction.editReply({
    content:
      "❌ Não foi possível gerar o transcript. " +
      "O ticket não foi apagado para evitar perda da conversa.",
    components: [],
  });

}
}

export async function cancelCloseTicket(interaction: any) {

  await interaction.update({
    content: "❌ Fechamento cancelado.",
    components: [],
  });
}
