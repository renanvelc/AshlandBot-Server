import {
  ChannelType,
  ChatInputCommandInteraction,
  GuildMember,
  MessageFlags,
  User,
  UserSelectMenuInteraction,
} from "discord.js";
import {
  ServiceAssignment,
  serviceAssignmentStore,
} from "../data/serviceAssignmentStore.js";
import {
  DenunciaAccusedIdentityResult,
  syncDenunciaAccusedIdentity,
} from "./denunciasBridgeService.js";
import { grantTicketParticipantAccess } from "./ticketParticipantService.js";
import { canManageTickets } from "../utils/staff.js";

export const DENUNCIA_PARTICIPANT_MANAGER_ROLE_IDS = [
  "1542750669520244836",
  "1548455499870113882",
] as const;

export function canAddDenunciado(member: Pick<GuildMember, "roles">): boolean {
  return DENUNCIA_PARTICIPANT_MANAGER_ROLE_IDS.some((roleId) =>
    member.roles.cache.has(roleId),
  );
}

export interface ParticipantAdditionDependencies {
  assignmentStore?: Pick<typeof serviceAssignmentStore, "getByChannelId">;
  canManageTickets?: typeof canManageTickets;
  now?: () => Date;
  logger?: Pick<Console, "info" | "error">;
  syncAccusedIdentity?: typeof syncDenunciaAccusedIdentity;
}

export type ParticipantAdditionInteraction =
  | ChatInputCommandInteraction
  | UserSelectMenuInteraction;

export type ParticipantResponder = (content: string) => Promise<void>;

function accusedIdentityWasSynced(result: DenunciaAccusedIdentityResult): boolean {
  return result.kind === "synced" || result.kind === "already_synced";
}

function validTarget(
  interaction: ParticipantAdditionInteraction,
  selectedUser: User,
): boolean {
  return !selectedUser.bot &&
    selectedUser.id !== interaction.client.user.id &&
    selectedUser.id !== interaction.user.id;
}

function isActiveAssignment(
  assignment: ServiceAssignment | undefined,
  guildId: string,
  channelId: string,
): assignment is ServiceAssignment {
  return Boolean(
    assignment &&
    assignment.channelId === channelId &&
    assignment.guildId === guildId &&
    !assignment.isClosing,
  );
}

export async function addPlayerToRegisteredService(
  interaction: ParticipantAdditionInteraction,
  selectedUser: User,
  respond: ParticipantResponder,
  dependencies: ParticipantAdditionDependencies = {},
): Promise<void> {
  if (
    !interaction.inCachedGuild() ||
    interaction.channel?.type !== ChannelType.GuildText
  ) {
    await respond("❌ Este comando só pode ser usado em atendimentos registrados.");
    return;
  }

  const assignmentStore = dependencies.assignmentStore ?? serviceAssignmentStore;
  const assignment = assignmentStore.getByChannelId(interaction.channel.id);
  if (
    !isActiveAssignment(assignment, interaction.guildId, interaction.channel.id) ||
    (assignment.serviceKind !== "ticket" && assignment.serviceKind !== "proposal")
  ) {
    await respond(
      assignment?.isClosing
        ? "❌ Este atendimento já está em processo de fechamento."
        : "❌ Este comando só pode ser usado em atendimentos registrados.",
    );
    return;
  }

  if (assignment.serviceKind === "ticket" && assignment.ticketType === "denuncia") {
    await respond("❌ Use /adicionar-denunciado para preservar a sincronização da denúncia.");
    return;
  }

  if (!(dependencies.canManageTickets ?? canManageTickets)(interaction.member)) {
    await respond("❌ Você não tem permissão para usar este comando.");
    return;
  }

  if (!validTarget(interaction, selectedUser)) {
    await respond("❌ Selecione outro membro válido do servidor.");
    return;
  }

  const targetMember = await interaction.guild.members.fetch(selectedUser.id).catch(() => null);
  if (
    !targetMember ||
    targetMember.guild.id !== interaction.guildId ||
    (targetMember.user?.bot ?? selectedUser.bot)
  ) {
    await respond("❌ Selecione um membro válido do servidor.");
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
    await respond(
      alreadyHadAccess
        ? "ℹ️ Este membro já possuía acesso explícito ao atendimento."
        : `✅ Membro adicionado ao atendimento. <@${targetMember.id}> agora pode visualizar e conversar neste canal.`,
    );
  } catch (error) {
    (dependencies.logger ?? console).error(
      "[ADICIONAR-PLAYER] Falha ao aplicar overwrite individual.",
      {
        channelId: interaction.channel.id,
        serviceKind: assignment.serviceKind,
        ticketType: assignment.ticketType,
        targetMemberId: targetMember.id,
        staffUserId: interaction.user.id,
        error,
      },
    );
    await respond("❌ Não foi possível adicionar o membro ao atendimento.");
  }
}

export async function addDenunciadoToRegisteredService(
  interaction: ParticipantAdditionInteraction,
  selectedUser: User,
  respond: ParticipantResponder,
  dependencies: ParticipantAdditionDependencies = {},
): Promise<void> {
  if (
    !interaction.inCachedGuild() ||
    interaction.channel?.type !== ChannelType.GuildText
  ) {
    await respond("❌ Este comando só pode ser usado em tickets de denúncia.");
    return;
  }

  if (!canAddDenunciado(interaction.member)) {
    await respond("❌ Você não tem permissão para usar este comando.");
    return;
  }

  const assignmentStore = dependencies.assignmentStore ?? serviceAssignmentStore;
  const assignment = assignmentStore.getByChannelId(interaction.channel.id);
  if (
    !isActiveAssignment(assignment, interaction.guildId, interaction.channel.id) ||
    assignment.serviceKind !== "ticket" ||
    assignment.ticketType !== "denuncia"
  ) {
    await respond(
      assignment?.isClosing
        ? "❌ Este atendimento já está em processo de fechamento."
        : "❌ Este comando só pode ser usado em tickets de denúncia.",
    );
    return;
  }

  if (!validTarget(interaction, selectedUser)) {
    await respond("❌ Selecione um membro válido do servidor.");
    return;
  }

  const targetMember = await interaction.guild.members.fetch(selectedUser.id).catch(() => null);
  if (
    !targetMember ||
    targetMember.guild.id !== interaction.guildId ||
    (targetMember.user?.bot ?? selectedUser.bot)
  ) {
    await respond("❌ Selecione um membro válido do servidor.");
    return;
  }

  const channel = interaction.channel;
  const logger = dependencies.logger ?? console;
  let alreadyHadAccess: boolean;
  try {
    ({ alreadyHadAccess } = await grantTicketParticipantAccess(
      channel,
      targetMember.id,
      `Denunciado adicionado por ${interaction.user.tag} (${interaction.user.id})`,
    ));
  } catch (error) {
    logger.error("[ADICIONAR-DENUNCIADO] Falha ao aplicar overwrite individual.", {
      channelId: channel.id,
      reportId: assignment.denunciaReportId,
      targetMemberId: targetMember.id,
      staffUserId: interaction.user.id,
      error,
    });
    await respond("❌ Não foi possível adicionar o membro ao ticket.");
    return;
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
    await respond("⚠️ O acesso ao ticket está correto, mas a sincronização interna ficou incompleta.");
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
    logger.error("[ADICIONAR-DENUNCIADO] Acesso concedido, mas a sincronização interna falhou.", {
      ...auditMetadata,
      syncResult: syncResult.kind,
      ...("status" in syncResult ? { status: syncResult.status } : {}),
    });
    await respond("⚠️ O acesso ao ticket está correto, mas a sincronização interna falhou.");
    return;
  }

  logger.info("[ADICIONAR-DENUNCIADO]", auditMetadata);
  await respond(
    alreadyHadAccess
      ? "ℹ️ Este membro já possuía acesso ao ticket e sua identidade interna está sincronizada."
      : "✅ Membro adicionado ao ticket.\n" +
        `<@${targetMember.id}> agora pode visualizar e conversar neste canal.`,
  );
}

export function ephemeralCommandResponder(
  interaction: ChatInputCommandInteraction,
): ParticipantResponder {
  return async (content) => {
    await interaction.reply({ content, flags: MessageFlags.Ephemeral });
  };
}
