import {
  ChannelType,
  ChatInputCommandInteraction,
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";
import { serviceAssignmentStore } from "../data/serviceAssignmentStore.js";
import { grantTicketParticipantAccess } from "../services/ticketParticipantService.js";
import { canManageTickets } from "../utils/staff.js";

interface AddPlayerDependencies {
  assignmentStore?: Pick<typeof serviceAssignmentStore, "getByChannelId">;
  canManageTickets?: typeof canManageTickets;
  logger?: Pick<Console, "info" | "error">;
  now?: () => Date;
}

export const adicionarJogadorCommand = {
  data: new SlashCommandBuilder()
    .setName("adicionar-player")
    .setDescription("Adiciona um jogador ao atendimento atual.")
    .addUserOption((option) =>
      option
        .setName("membro")
        .setDescription("Jogador que receberá acesso ao atendimento")
        .setRequired(true),
    ),

  async execute(
    interaction: ChatInputCommandInteraction,
    dependencies: AddPlayerDependencies = {},
  ): Promise<void> {
    if (
      !interaction.inCachedGuild() ||
      interaction.channel?.type !== ChannelType.GuildText
    ) {
      await interaction.reply({
        content: "❌ Este comando só pode ser usado em atendimentos registrados.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const assignmentStore = dependencies.assignmentStore ?? serviceAssignmentStore;
    const assignment = assignmentStore.getByChannelId(interaction.channel.id);
    if (
      !assignment ||
      assignment.guildId !== interaction.guildId ||
      (assignment.serviceKind !== "ticket" && assignment.serviceKind !== "proposal")
    ) {
      await interaction.reply({
        content: "❌ Este comando só pode ser usado em atendimentos registrados.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (assignment.serviceKind === "ticket" && assignment.ticketType === "denuncia") {
      await interaction.reply({
        content: "❌ Use /adicionar-denunciado para preservar a sincronização da denúncia.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!(dependencies.canManageTickets ?? canManageTickets)(interaction.member)) {
      await interaction.reply({
        content: "❌ Você não tem permissão para usar este comando.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const selectedUser = interaction.options.getUser("membro", true);
    if (
      selectedUser.bot ||
      selectedUser.id === interaction.client.user.id ||
      selectedUser.id === interaction.user.id
    ) {
      await interaction.reply({
        content: "❌ Selecione outro membro válido do servidor.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const targetMember = await interaction.guild.members
      .fetch(selectedUser.id)
      .catch(() => null);
    if (!targetMember || targetMember.guild.id !== interaction.guildId) {
      await interaction.reply({
        content: "❌ Selecione um membro válido do servidor.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    try {
      const { alreadyHadAccess } = await grantTicketParticipantAccess(
        interaction.channel,
        targetMember.id,
        `Participante adicionado por ${interaction.user.tag} (${interaction.user.id})`,
      );
      (dependencies.logger ?? console).info("[ADICIONAR-PLAYER]", {
        channelId: interaction.channel.id,
        serviceKind: assignment.serviceKind,
        ticketType: assignment.ticketType,
        targetMemberId: targetMember.id,
        staffUserId: interaction.user.id,
        alreadyHadAccess,
        timestamp: (dependencies.now ?? (() => new Date()))().toISOString(),
      });
      await interaction.reply({
        content: alreadyHadAccess
          ? "ℹ️ Este membro já possuía acesso explícito ao atendimento."
          : `✅ Membro adicionado ao atendimento. <@${targetMember.id}> agora pode visualizar e conversar neste canal.`,
        flags: MessageFlags.Ephemeral,
      });
    } catch (error) {
      (dependencies.logger ?? console).error("[ADICIONAR-PLAYER] Falha ao aplicar overwrite individual.", {
        channelId: interaction.channel.id,
        serviceKind: assignment.serviceKind,
        ticketType: assignment.ticketType,
        targetMemberId: targetMember.id,
        staffUserId: interaction.user.id,
        error,
      });
      await interaction.reply({
        content: "❌ Não foi possível adicionar o membro ao atendimento.",
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
