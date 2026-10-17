import {
  ButtonInteraction,
  ChannelType,
  GuildMember,
  MessageFlags,
} from "discord.js";
import {
  NotificationAuthorization,
  ServiceAssignment,
  ServiceKind,
  serviceAssignmentStore,
  serviceNotificationStore,
} from "../data/serviceAssignmentStore.js";
import { canManageTickets } from "../utils/staff.js";
import {
  buildServiceNotificationMessage,
  getServiceNotificationName,
  type ServiceNotificationMessage,
} from "../utils/serviceNotificationView.js";

interface NotificationRecipient {
  send(payload: ServiceNotificationMessage): Promise<unknown>;
}

interface SafeLogger {
  error(message: string, metadata: Record<string, unknown>): void;
}

type AssignmentReader = Pick<typeof serviceAssignmentStore, "getByChannelId">;
type NotificationPersistence = Pick<
  typeof serviceNotificationStore,
  "reserveNotification" | "completeNotification" | "releaseNotification"
>;

export interface ServiceNotificationHandlerDependencies {
  assignmentStore?: AssignmentReader;
  notificationStore?: NotificationPersistence;
  canManage?: (member: GuildMember) => boolean;
  fetchRequester?: (
    interaction: ButtonInteraction<"cached">,
    requesterUserId: string,
  ) => Promise<NotificationRecipient | null | undefined>;
  now?: () => number;
  logger?: SafeLogger;
}

function unixNow(): number {
  return Math.floor(Date.now() / 1_000);
}

function errorCode(error: unknown): string | number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" || typeof code === "number" ? code : undefined;
}

function safeErrorMetadata(
  stage: string,
  interaction: ButtonInteraction<"cached">,
  error: unknown,
): Record<string, unknown> {
  return {
    stage,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    staffUserId: interaction.user.id,
    code: errorCode(error) ?? "UNKNOWN",
    errorType: error instanceof Error ? error.name : typeof error,
  };
}

function authorizationFor(
  assignment: ServiceAssignment,
  member: GuildMember,
): NotificationAuthorization | undefined {
  if (assignment.assignedStaffId) {
    return assignment.assignedStaffId === member.id
      ? { kind: "assigned_staff" }
      : undefined;
  }

  if (assignment.assignedRoleId) {
    return member.roles.cache.has(assignment.assignedRoleId)
      ? { kind: "assigned_role", roleId: assignment.assignedRoleId }
      : undefined;
  }

  return { kind: "general_staff" };
}

async function editEphemeral(
  interaction: ButtonInteraction<"cached">,
  content: string,
): Promise<void> {
  await interaction.editReply({
    content,
    allowedMentions: { parse: [] },
  });
}

function reserveFailureMessage(
  result: Exclude<
    ReturnType<NotificationPersistence["reserveNotification"]>,
    { status: "reserved" }
  >,
): string {
  switch (result.status) {
    case "assignment_not_found":
    case "context_mismatch":
      return "❌ Este atendimento não possui um registro persistente válido.";
    case "missing_requester":
      return "❌ Este atendimento não possui um autor original persistido.";
    case "self_notification":
      return "❌ Você não pode notificar a si mesmo.";
    case "unauthorized":
      return "❌ Você não possui autorização para notificar o player neste atendimento.";
    case "closing":
      return "❌ Este atendimento já está em processo de fechamento.";
    case "cooldown":
      return `⏳ Este atendimento poderá enviar outra notificação <t:${result.nextAllowedAt}:R>.`;
    case "reservation_active":
      return "⏳ Outra notificação deste atendimento já está em andamento.";
  }
}

export async function handleServiceNotificationButton(
  interaction: ButtonInteraction,
  serviceKind: ServiceKind,
  dependencies: ServiceNotificationHandlerDependencies = {},
): Promise<void> {
  if (!interaction.inCachedGuild() || interaction.channel?.type !== ChannelType.GuildText) {
    await interaction.reply({
      content: "❌ Esta ação só pode ser utilizada em um atendimento no servidor.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (interaction.user.bot) {
    await interaction.reply({
      content: "❌ Bots não podem solicitar notificações de atendimento.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const assignmentStore = dependencies.assignmentStore ?? serviceAssignmentStore;
  const notificationStore = dependencies.notificationStore ?? serviceNotificationStore;
  const canManage = dependencies.canManage ?? canManageTickets;
  const now = dependencies.now ?? unixNow;
  const logger = dependencies.logger ?? console;

  if (!canManage(interaction.member)) {
    await editEphemeral(
      interaction,
      "❌ Apenas membros autorizados da Staff podem notificar o player.",
    );
    return;
  }

  const assignment = assignmentStore.getByChannelId(interaction.channelId);
  if (
    !assignment ||
    assignment.channelId !== interaction.channelId ||
    assignment.guildId !== interaction.guildId ||
    assignment.serviceKind !== serviceKind ||
    assignment.mainMessageId !== interaction.message.id
  ) {
    await editEphemeral(
      interaction,
      "❌ Este atendimento não possui um registro persistente válido.",
    );
    return;
  }

  if (!getServiceNotificationName(assignment.serviceKind, assignment.ticketType)) {
    await editEphemeral(interaction, "❌ Este tipo de atendimento não pode enviar notificações.");
    return;
  }

  if (!assignment.requesterUserId) {
    await editEphemeral(
      interaction,
      "❌ Este atendimento não possui um autor original persistido.",
    );
    return;
  }

  if (assignment.requesterUserId === interaction.user.id) {
    await editEphemeral(interaction, "❌ Você não pode notificar a si mesmo.");
    return;
  }

  const authorization = authorizationFor(assignment, interaction.member);
  if (!authorization) {
    await editEphemeral(
      interaction,
      "❌ Você não possui autorização para notificar o player neste atendimento.",
    );
    return;
  }

  let reserveResult: ReturnType<NotificationPersistence["reserveNotification"]>;
  try {
    reserveResult = notificationStore.reserveNotification({
      channelId: interaction.channelId,
      guildId: interaction.guildId,
      serviceKind,
      staffUserId: interaction.user.id,
      authorization,
      now: now(),
    });
  } catch (error) {
    logger.error(
      "[SERVICE-NOTIFICATION] Falha ao reservar notificação.",
      safeErrorMetadata("reserve", interaction, error),
    );
    await editEphemeral(
      interaction,
      "❌ Não foi possível iniciar a notificação agora. Tente novamente em instantes.",
    );
    return;
  }

  if (reserveResult.status !== "reserved") {
    await editEphemeral(interaction, reserveFailureMessage(reserveResult));
    return;
  }

  const { reservation } = reserveResult;
  const releaseReservation = (): void => {
    try {
      const released = notificationStore.releaseNotification(
        reservation.channelId,
        reservation.guildId,
        reservation.token,
      );
      if (released.status !== "released") {
        logger.error("[SERVICE-NOTIFICATION] Reserva não pôde ser liberada.", {
          stage: "release",
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          staffUserId: interaction.user.id,
          code: released.status,
        });
      }
    } catch (error) {
      logger.error(
        "[SERVICE-NOTIFICATION] Falha ao liberar reserva.",
        safeErrorMetadata("release", interaction, error),
      );
    }
  };

  let recipient: NotificationRecipient | null | undefined;
  try {
    recipient = dependencies.fetchRequester
      ? await dependencies.fetchRequester(interaction, reservation.requesterUserId)
      : await interaction.client.users.fetch(reservation.requesterUserId);
  } catch (error) {
    releaseReservation();
    logger.error(
      "[SERVICE-NOTIFICATION] Falha ao localizar destinatário.",
      safeErrorMetadata("fetch_requester", interaction, error),
    );
    await editEphemeral(
      interaction,
      errorCode(error) === 10013
        ? "❌ O autor original deste atendimento não está disponível no Discord."
        : "❌ Não foi possível acessar o jogador agora. Tente novamente em instantes.",
    );
    return;
  }

  if (!recipient) {
    releaseReservation();
    logger.error("[SERVICE-NOTIFICATION] Destinatário indisponível.", {
      stage: "fetch_requester",
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      staffUserId: interaction.user.id,
      code: "USER_UNAVAILABLE",
    });
    await editEphemeral(
      interaction,
      "❌ O autor original deste atendimento não está disponível no Discord.",
    );
    return;
  }

  const dmPayload = buildServiceNotificationMessage({
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    serviceKind: assignment.serviceKind,
    ticketType: assignment.ticketType,
    staffDisplayName: interaction.member.displayName,
  });

  try {
    await recipient.send(dmPayload);
  } catch (error) {
    releaseReservation();
    logger.error(
      "[SERVICE-NOTIFICATION] Falha no envio da DM.",
      safeErrorMetadata("send_dm", interaction, error),
    );
    await editEphemeral(
      interaction,
      errorCode(error) === 50007
        ? "❌ Não foi possível enviar a notificação porque o jogador não aceita mensagens privadas."
        : "❌ Não foi possível enviar a notificação agora. Tente novamente em instantes.",
    );
    return;
  }

  try {
    const completion = notificationStore.completeNotification(
      reservation.channelId,
      reservation.guildId,
      reservation.token,
      now(),
    );
    if (completion.status !== "completed") {
      logger.error("[SERVICE-NOTIFICATION] DM enviada sem confirmação persistente.", {
        stage: "complete",
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        staffUserId: interaction.user.id,
        code: completion.status,
      });
      await editEphemeral(
        interaction,
        "⚠️ A notificação foi enviada, mas a confirmação interna não pôde ser concluída. Não tente reenviar imediatamente.",
      );
      return;
    }
  } catch (error) {
    logger.error(
      "[SERVICE-NOTIFICATION] DM enviada sem confirmação persistente.",
      safeErrorMetadata("complete", interaction, error),
    );
    await editEphemeral(
      interaction,
      "⚠️ A notificação foi enviada, mas a confirmação interna não pôde ser concluída. Não tente reenviar imediatamente.",
    );
    return;
  }

  await editEphemeral(interaction, "✅ Notificação enviada ao player com sucesso.");
}
