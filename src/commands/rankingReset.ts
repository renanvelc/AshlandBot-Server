import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChatInputCommandInteraction,
  GuildMember,
  SlashCommandBuilder,
} from "discord.js";
import { ticketRankingStore } from "../data/ticketRanking.js";
import { hasConfiguredStaffRole } from "../utils/staff.js";

function isAuthorized(member: GuildMember): boolean {
  const roleIds = process.env.RANKING_RESET_ROLE_IDS
    ?.split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  return roleIds?.some((roleId) => member.roles.cache.has(roleId)) ?? false;
}

export const rankingResetCommand = {
  data: new SlashCommandBuilder()
    .setName("ranking-reset")
    .setDescription("Reseta o ranking de tickets fechados da Staff.")
    .addUserOption((option) => option
      .setName("usuario")
      .setDescription("Usuário cujo ranking será resetado. Se não informado, reseta todo o ranking.")
      .setRequired(false)),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guild || !isAuthorized(interaction.member as GuildMember)) {
      await interaction.reply({ content: "❌ Apenas membros autorizados da Staff podem resetar o ranking.", ephemeral: true });
      return;
    }

    const targetUser = interaction.options.getUser("usuario");
    let targetId = "all";
    let confirmationText: string;

    if (targetUser) {
      const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);

      if (!targetMember || !hasConfiguredStaffRole(targetMember)) {
        await interaction.reply({ content: "❌ O usuário selecionado não pertence à Staff configurada e não pode ter o ranking resetado.", ephemeral: true });
        return;
      }

      targetId = targetUser.id;
      const total = ticketRankingStore.countClosures(targetId);
      confirmationText = `⚠️ **Confirmar reset do ranking**\n\nStaff: ${targetUser}\nTickets registrados: **${total}**`;
    } else {
      const total = ticketRankingStore.countClosures();
      confirmationText = `⚠️ **Confirmar reset do ranking**\n\nTodos os registros de ranking serão removidos.\nTotal de registros: **${total}**`;
    }

    const confirmButton = new ButtonBuilder()
      .setCustomId(`ranking_reset_confirm_${interaction.user.id}_${targetId}`)
      .setLabel("Confirmar")
      .setEmoji("✅")
      .setStyle(ButtonStyle.Danger);
    const cancelButton = new ButtonBuilder()
      .setCustomId(`ranking_reset_cancel_${interaction.user.id}_${targetId}`)
      .setLabel("Cancelar")
      .setEmoji("❌")
      .setStyle(ButtonStyle.Secondary);

    await interaction.reply({
      content: confirmationText,
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(confirmButton, cancelButton)],
      ephemeral: true,
    });
  },
};

export async function handleRankingResetButton(interaction: ButtonInteraction) {
  const match = interaction.customId.match(/^ranking_reset_(confirm|cancel)_(\d+)_(all|\d+)$/);

  if (!match || !interaction.guild) return;

  const [, action, requesterId, targetId] = match;
  const member = interaction.member as GuildMember;

  if (interaction.user.id !== requesterId || !isAuthorized(member)) {
    await interaction.reply({ content: "❌ Você não possui permissão para confirmar este reset.", ephemeral: true });
    return;
  }

  if (action === "cancel") {
    await interaction.update({ content: "❌ Reset do ranking cancelado.", components: [] });
    return;
  }

  await interaction.update({ content: "⏳ Resetando o ranking da Staff...", components: [] });
  const staffUserId = targetId === "all" ? undefined : targetId;
  const removedRecords = ticketRankingStore.resetRanking(staffUserId);
  const scope = staffUserId ? `<@${staffUserId}>` : "geral";

  console.log(`Ranking ${scope} resetado por ${interaction.user.id}: ${removedRecords} registros removidos.`);
  await interaction.editReply({ content: `✅ Reset ${scope} concluído. **${removedRecords}** registro${removedRecords === 1 ? "" : "s"} removido${removedRecords === 1 ? "" : "s"}.`, components: [] });
}
