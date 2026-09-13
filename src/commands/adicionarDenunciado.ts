import {
  ChannelType,
  ChatInputCommandInteraction,
  GuildMember,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextChannel,
} from "discord.js";
import { serviceAssignmentStore } from "../data/serviceAssignmentStore.js";

export const DENUNCIA_PARTICIPANT_MANAGER_ROLE_IDS = [
  "1542750669520244836",
  "1548455499870113882",
] as const;

const PARTICIPANT_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
] as const;

interface AddDenunciadoDependencies {
  assignmentStore?: Pick<typeof serviceAssignmentStore, "getByChannelId">;
  now?: () => Date;
  logger?: Pick<Console, "info" | "error">;
}

export function canAddDenunciado(member: Pick<GuildMember, "roles">): boolean {
  return DENUNCIA_PARTICIPANT_MANAGER_ROLE_IDS.some((roleId) =>
    member.roles.cache.has(roleId),
  );
}

function hasExplicitParticipantAccess(channel: TextChannel, memberId: string): boolean {
  const overwrite = channel.permissionOverwrites.cache.get(memberId);
  return Boolean(
    overwrite?.type === OverwriteType.Member &&
    PARTICIPANT_PERMISSIONS.every((permission) => overwrite.allow.has(permission)),
  );
}

export const adicionarDenunciadoCommand = {
  data: new SlashCommandBuilder()
    .setName("adicionar-denunciado")
    .setDescription("Adiciona um membro ao ticket de denúncia atual.")
    .addUserOption((option) =>
      option
        .setName("membro")
        .setDescription("Membro que será adicionado ao ticket de denúncia")
        .setRequired(true),
    ),

  async execute(
    interaction: ChatInputCommandInteraction,
    dependencies: AddDenunciadoDependencies = {},
  ): Promise<void> {
    if (
      !interaction.inCachedGuild() ||
      interaction.channel?.type !== ChannelType.GuildText
    ) {
      await interaction.reply({
        content: "❌ Este comando só pode ser usado em tickets de denúncia.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!canAddDenunciado(interaction.member)) {
      await interaction.reply({
        content: "❌ Você não tem permissão para usar este comando.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const assignmentStore = dependencies.assignmentStore ?? serviceAssignmentStore;
    const assignment = assignmentStore.getByChannelId(interaction.channel.id);
    if (
      !assignment ||
      assignment.guildId !== interaction.guildId ||
      assignment.serviceKind !== "ticket" ||
      assignment.ticketType !== "denuncia"
    ) {
      await interaction.reply({
        content: "❌ Este comando só pode ser usado em tickets de denúncia.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const selectedUser = interaction.options.getUser("membro", true);
    if (selectedUser.bot || selectedUser.id === interaction.client.user.id) {
      await interaction.reply({
        content: "❌ Selecione um membro válido do servidor.",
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

    const channel = interaction.channel;
    if (hasExplicitParticipantAccess(channel, targetMember.id)) {
      await interaction.reply({
        content: "ℹ️ Este membro já está adicionado ao ticket.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    try {
      await channel.permissionOverwrites.edit(
        targetMember.id,
        {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
        },
        {
          reason:
            `Denunciado adicionado por ${interaction.user.tag} ` +
            `(${interaction.user.id})`,
        },
      );
    } catch (error) {
      (dependencies.logger ?? console).error(
        "[ADICIONAR-DENUNCIADO] Falha ao aplicar overwrite individual.",
        {
          channelId: channel.id,
          reportId: assignment.denunciaReportId,
          targetMemberId: targetMember.id,
          staffUserId: interaction.user.id,
          error,
        },
      );
      await interaction.reply({
        content: "❌ Não foi possível adicionar o membro ao ticket.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    (dependencies.logger ?? console).info("[ADICIONAR-DENUNCIADO]", {
      channelId: channel.id,
      reportId: assignment.denunciaReportId,
      targetMemberId: targetMember.id,
      staffUserId: interaction.user.id,
      timestamp: (dependencies.now ?? (() => new Date()))().toISOString(),
    });

    await interaction.reply({
      content:
        "✅ Membro adicionado ao ticket.\n" +
        `<@${targetMember.id}> agora pode visualizar e conversar neste canal.`,
      flags: MessageFlags.Ephemeral,
    });
  },
};
