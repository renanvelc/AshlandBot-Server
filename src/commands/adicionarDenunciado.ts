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
import {
  DenunciaAccusedIdentityResult,
  syncDenunciaAccusedIdentity,
} from "../services/denunciasBridgeService.js";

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
  syncAccusedIdentity?: typeof syncDenunciaAccusedIdentity;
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

function accusedIdentityWasSynced(result: DenunciaAccusedIdentityResult): boolean {
  return result.kind === "synced" || result.kind === "already_synced";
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
    const logger = dependencies.logger ?? console;
    const alreadyHadAccess = hasExplicitParticipantAccess(channel, targetMember.id);

    if (!alreadyHadAccess) {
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
        logger.error(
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
    }

    const addedAt = (dependencies.now ?? (() => new Date()))().toISOString();
    const auditMetadata = {
      channelId: channel.id,
      reportId: assignment.denunciaReportId,
      targetMemberId: targetMember.id,
      staffUserId: interaction.user.id,
      timestamp: addedAt,
    };

    if (!assignment.denunciaReportId) {
      logger.error(
        "[ADICIONAR-DENUNCIADO] Acesso concedido, mas a denúncia não possui reportId persistido.",
        auditMetadata,
      );
      await interaction.reply({
        content:
          "⚠️ O acesso ao ticket está correto, mas a sincronização interna ficou incompleta.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    let syncResult: DenunciaAccusedIdentityResult;
    try {
      syncResult = await (dependencies.syncAccusedIdentity ?? syncDenunciaAccusedIdentity)({
        reportId: assignment.denunciaReportId,
        sourceGuildId: assignment.guildId,
        accusedUserId: targetMember.id,
        accusedDisplayName: targetMember.displayName,
        addedByStaffId: interaction.user.id,
        addedAt,
      });
    } catch {
      syncResult = { kind: "unexpected_failure" };
    }

    if (!accusedIdentityWasSynced(syncResult)) {
      logger.error(
        "[ADICIONAR-DENUNCIADO] Acesso concedido, mas a sincronização interna falhou.",
        {
          ...auditMetadata,
          syncResult: syncResult.kind,
          ...("status" in syncResult ? { status: syncResult.status } : {}),
        },
      );
      await interaction.reply({
        content:
          "⚠️ O acesso ao ticket está correto, mas a sincronização interna falhou.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    logger.info("[ADICIONAR-DENUNCIADO]", auditMetadata);

    await interaction.reply({
      content: alreadyHadAccess
        ? "ℹ️ Este membro já possuía acesso ao ticket e sua identidade interna está sincronizada."
        : "✅ Membro adicionado ao ticket.\n" +
          `<@${targetMember.id}> agora pode visualizar e conversar neste canal.`,
      flags: MessageFlags.Ephemeral,
    });
  },
};
