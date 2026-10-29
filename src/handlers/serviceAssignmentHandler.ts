import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChannelType,
  GuildMember,
  Message,
  MessageEditOptions,
  MessageFlags,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  StringSelectMenuInteraction,
  TextChannel,
} from "discord.js";
import {
  ServiceAssignment,
  ServiceKind,
  serviceAssignmentStore,
} from "../data/serviceAssignmentStore.js";
import { canManageTickets } from "../utils/staff.js";
import {
  isCommonTicketType,
  rebuildTicketServiceMessage,
  TICKET_SERVICE_BUTTON_IDS,
} from "../utils/ticketServiceView.js";
import {
  PROPOSTA_SERVICE_BUTTON_IDS,
  rebuildPropostaServiceMessage,
} from "../utils/propostaServiceView.js";
import {
  buildServiceActionRow,
  buildServiceStateEmbeds,
  buildServiceStateFields,
} from "../utils/serviceLegacyView.js";
import { enqueueServiceAction } from "../services/serviceActionQueue.js";
import {
  claimDenunciaServiceAndRefreshLocked,
  denunciaServiceRefreshErrorMetadata,
  routeDenunciaServiceAndRefreshLocked,
  type DenunciaServiceMessageRefreshResult,
  type DenunciaServiceRefreshOperation,
} from "../services/denunciaServiceMessageRefresh.js";
import {
  configuredClaimBypassRoleIds,
  SERVICE_ROUTING_ROLES,
} from "../config/discordResources.js";

export {
  buildServiceActionRow,
  buildServiceStateEmbeds,
  buildServiceStateFields,
  enqueueServiceAction,
};

const buttonIds: Record<ServiceKind, { claim: string; route: string; close: string }> = {
  ticket: {
    ...TICKET_SERVICE_BUTTON_IDS,
  },
  proposal: {
    ...PROPOSTA_SERVICE_BUTTON_IDS,
  },
};

const allowedRoutingRoleIds = new Set<string>(
  SERVICE_ROUTING_ROLES.map((area) => area.roleId),
);
export const CLAIM_AREA_BYPASS_ROLE_IDS = configuredClaimBypassRoleIds();
const areaSelectPattern =
  /^service_route_area_select:(ticket|proposal):([1-9]\d*):([1-9]\d*)(?::(\d+))?$/;
const areaPagePattern =
  /^service_route_area_page:(ticket|proposal):([1-9]\d*):([1-9]\d*):(\d+)$/;
const ROUTING_PAGE_SIZE = 25;
const CHANNEL_NAME_DEBOUNCE_MS = 2_500;
let channelNameRequestSequence = 0;

interface ChannelNameSyncState {
  channel: TextChannel;
  dirty: boolean;
  running: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  latestRequestId: number;
}

interface DesiredChannelName {
  desiredName: string;
  requestId: number;
}

const channelNameSyncStates = new Map<string, ChannelNameSyncState>();

interface AreaSelectData {
  serviceKind: ServiceKind;
  channelId: string;
  initiatingStaffId: string;
}

interface AreaPageData extends AreaSelectData {
  page: number;
}

export interface RoutingRoleOption {
  label: string;
  roleId: string;
}

export function buildServiceRoutingComponents(
  roles: readonly RoutingRoleOption[],
  serviceKind: ServiceKind,
  channelId: string,
  initiatingStaffId: string,
  page = 0,
): ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[] {
  if (roles.length === 0) return [];

  const pageCount = Math.ceil(roles.length / ROUTING_PAGE_SIZE);
  const currentPage = Math.min(Math.max(page, 0), pageCount - 1);
  const pageRoles = roles.slice(
    currentPage * ROUTING_PAGE_SIZE,
    (currentPage + 1) * ROUTING_PAGE_SIZE,
  );
  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(
      `service_route_area_select:${serviceKind}:${channelId}:${initiatingStaffId}:${currentPage}`,
    )
    .setPlaceholder(pageCount === 1
      ? "Selecionar área"
      : `Selecionar área — página ${currentPage + 1}/${pageCount}`)
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(pageRoles.map((area) => ({
      label: area.label,
      value: area.roleId,
    })));

  const rows: ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[] = [
    new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu),
  ];
  if (pageCount > 1) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(
            `service_route_area_page:${serviceKind}:${channelId}:${initiatingStaffId}:${Math.max(currentPage - 1, 0)}`,
          )
          .setLabel("Anterior")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(currentPage === 0),
        new ButtonBuilder()
          .setCustomId(
            `service_route_area_page:${serviceKind}:${channelId}:${initiatingStaffId}:${Math.min(currentPage + 1, pageCount - 1)}`,
          )
          .setLabel("Próxima")
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(currentPage === pageCount - 1),
      ),
    );
  }
  return rows;
}

export function canClaimService(
  member: GuildMember,
  assignment: Pick<
    ServiceAssignment,
    "serviceKind" | "ticketType" | "assignedRoleId"
  >,
): boolean {
  if (!canManageTickets(member)) return false;
  if (!assignment.assignedRoleId) return true;
  if (member.roles.cache.has(assignment.assignedRoleId)) return true;

  const specialRoleApplies =
    assignment.serviceKind === "ticket" && assignment.ticketType !== "doacoes";
  return specialRoleApplies && CLAIM_AREA_BYPASS_ROLE_IDS.some((roleId) =>
    member.roles.cache.has(roleId),
  );
}

type RouteOutcome =
  | { routed: false; error: string; removeComponents: boolean }
  | {
      routed: true;
      mainMessageId: string;
      previousStaffId: string;
      previousRoleId: string | null;
      previousRoleOverwriteCreated: boolean;
      refreshedDenuncia: boolean;
      denunciaRefreshFailed: boolean;
    };

function isSuccessfulDenunciaRefresh(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const kind = (value as { kind?: unknown }).kind;
  return kind === "updated_v2" || kind === "updated_v1_fallback";
}

function logDenunciaRefreshFailure(
  operation: Extract<DenunciaServiceRefreshOperation, "claim" | "route">,
  assignment: ServiceAssignment,
  refresh: DenunciaServiceMessageRefreshResult | undefined,
  refreshError: unknown,
): void {
  if (refreshError) {
    console.error(
      "[DENUNCIA-REFRESH] falha",
      denunciaServiceRefreshErrorMetadata(refreshError),
    );
    return;
  }

  if (!refresh || isSuccessfulDenunciaRefresh(refresh)) return;
  const stage = refresh.kind === "incompatible_message"
    ? "detection"
    : refresh.kind === "not_found" && refresh.resource === "message"
      ? "fetch"
      : "snapshot";
  console.error("[DENUNCIA-REFRESH] falha", {
    operation,
    channelId: assignment.channelId,
    reportId: assignment.denunciaReportId,
    mainMessageId: assignment.mainMessageId,
    stage,
    snapshotSource: "unknown",
    messageKind: "unknown",
    resultKind: refresh.kind,
  });
}

function logAssignmentStage(
  stage: string,
  interaction: ButtonInteraction<"cached"> | StringSelectMenuInteraction<"cached">,
  serviceKind: ServiceKind,
  roleId?: string | null,
): void {
  console.log("[ASSIGNMENT]", {
    stage,
    channelId: interaction.channelId,
    type: serviceKind,
    userId: interaction.user.id,
    roleId: roleId ?? null,
  });
}

async function finishMutationReply(
  interaction: ButtonInteraction<"cached"> | StringSelectMenuInteraction<"cached">,
  serviceKind: ServiceKind,
  stage: "claim:reply" | "route:reply",
  content: string,
  roleId?: string | null,
): Promise<void> {
  logAssignmentStage(stage, interaction, serviceKind, roleId);

  try {
    await interaction.editReply({
      content,
      components: [],
      allowedMentions: { parse: [] },
    });
    logAssignmentStage(`${stage}:done`, interaction, serviceKind, roleId);
  } catch (error) {
    console.error(`[ASSIGNMENT] ${stage}:error`, {
      channelId: interaction.channelId,
      type: serviceKind,
      userId: interaction.user.id,
      roleId: roleId ?? null,
      error,
    });

    try {
      await interaction.followUp({
        content,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      console.log(`[ASSIGNMENT] ${stage}:follow-up`, {
        channelId: interaction.channelId,
        type: serviceKind,
        userId: interaction.user.id,
        roleId: roleId ?? null,
      });
    } catch (followUpError) {
      console.error(`[ASSIGNMENT] ${stage}:follow-up-error`, {
        channelId: interaction.channelId,
        type: serviceKind,
        userId: interaction.user.id,
        roleId: roleId ?? null,
        error: followUpError,
      });
      throw followUpError;
    }
  }
}

function parseAreaSelectCustomId(customId: string): AreaSelectData | undefined {
  const match = areaSelectPattern.exec(customId);
  if (!match) {
    return undefined;
  }

  return {
    serviceKind: match[1] as ServiceKind,
    channelId: match[2],
    initiatingStaffId: match[3],
  };
}

function parseAreaPageCustomId(customId: string): AreaPageData | undefined {
  const match = areaPagePattern.exec(customId);
  if (!match) return undefined;
  return {
    serviceKind: match[1] as ServiceKind,
    channelId: match[2],
    initiatingStaffId: match[3],
    page: Number(match[4]),
  };
}

function validateStoredService(
  assignment: ServiceAssignment | undefined,
  guildId: string,
  channelId: string,
  serviceKind: ServiceKind,
  mainMessageId?: string,
): string | undefined {
  if (!assignment) {
    return "❌ Este atendimento não está registrado. Crie um novo atendimento para utilizar estas ações.";
  }

  if (
    assignment.guildId !== guildId ||
    assignment.channelId !== channelId ||
    assignment.serviceKind !== serviceKind
  ) {
    return "❌ Os dados persistidos deste atendimento não correspondem ao canal atual.";
  }

  if (mainMessageId && assignment.mainMessageId !== mainMessageId) {
    return "❌ Esta ação só pode ser utilizada na mensagem principal do atendimento.";
  }

  return undefined;
}

function hasAssignmentPermissions(channel: TextChannel, botUserId: string): boolean {
  return channel.permissionsFor(botUserId)?.has([
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.SendMessages,
  ]) ?? false;
}


export function usesTicketServiceV2(assignment: ServiceAssignment): boolean {
  return assignment.serviceKind === "ticket" && isCommonTicketType(assignment.ticketType);
}

export function usesServiceComponentsV2(assignment: ServiceAssignment): boolean {
  return usesTicketServiceV2(assignment) || assignment.serviceKind === "proposal";
}

export function buildServiceMessageUpdate(
  message: Message,
  assignment: ServiceAssignment,
  serviceKind: ServiceKind,
): MessageEditOptions {
  if (usesTicketServiceV2(assignment)) {
    return rebuildTicketServiceMessage(message, {
      assignedStaffId: assignment.assignedStaffId,
      assignedRoleId: assignment.assignedRoleId,
    });
  }

  if (assignment.serviceKind === "proposal") {
    return rebuildPropostaServiceMessage(message, {
      assignedStaffId: assignment.assignedStaffId,
      assignedRoleId: assignment.assignedRoleId,
    });
  }

  return {
    embeds: buildServiceStateEmbeds(message, assignment),
    components: [
      buildServiceActionRow(
        serviceKind,
        assignment.assignedStaffId !== null,
      ),
    ],
  };
}

export async function updateServiceMainMessage(
  message: Message,
  assignment: ServiceAssignment,
  serviceKind: ServiceKind,
): Promise<void> {
  const update = buildServiceMessageUpdate(message, assignment, serviceKind);

  if (
    usesServiceComponentsV2(assignment) &&
    !message.flags.has(MessageFlags.IsComponentsV2)
  ) {
    await message.edit({ content: null, embeds: [], components: [] });
  }

  await message.edit(update);
}

export function buildAssignedChannelName(
  serviceKind: ServiceKind,
  displayName: string,
): string {
  const prefix = serviceKind === "proposal" ? "proposta" : "ticket";
  const normalizedName = displayName
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);

  return `${prefix}-${normalizedName || "staff"}`;
}

function logChannelNameError(
  channelId: string,
  requestId: number,
  error: unknown,
): void {
  const errorRecord = typeof error === "object" && error !== null
    ? error as Record<string, unknown>
    : undefined;
  const errorCode = errorRecord?.code;

  console.error("[CHANNEL-NAME] error", {
    requestId,
    channelId,
    code: typeof errorCode === "string" || typeof errorCode === "number"
      ? errorCode
      : "UNKNOWN",
    message: error instanceof Error ? error.message : String(error),
  });
}

async function resolveDesiredChannelName(
  state: ChannelNameSyncState,
  requestId: number,
): Promise<DesiredChannelName | undefined> {
  const { channel } = state;
  const assignment = serviceAssignmentStore.getByChannelId(channel.id);

  console.log("[CHANNEL-NAME] current-state", {
    requestId,
    channelId: channel.id,
    type: assignment?.serviceKind ?? null,
    assignedStaffId: assignment?.assignedStaffId ?? null,
    assignedRoleId: assignment?.assignedRoleId ?? null,
  });

  if (!assignment || assignment.guildId !== channel.guild.id) {
    console.error("[CHANNEL-NAME] error", {
      requestId,
      channelId: channel.id,
      code: "INVALID_STATE",
      message: "Atendimento ausente ou vinculado a outro servidor.",
    });
    return undefined;
  }

  let desiredName: string;
  if (!assignment.assignedStaffId) {
    console.log("[CHANNEL-NAME] desired", {
      requestId,
      channelId: channel.id,
      currentName: channel.name,
      desiredName: null,
      reason: "no-assigned-staff",
    });
    return undefined;
  }

  const assignedMember = await channel.guild.members
    .fetch(assignment.assignedStaffId)
    .catch(() => null);

  if (!assignedMember) {
    console.error("[CHANNEL-NAME] error", {
      requestId,
      channelId: channel.id,
      code: "MEMBER_NOT_FOUND",
      message: `Membro ${assignment.assignedStaffId} não encontrado no servidor.`,
    });
    return undefined;
  }

  console.log("[CHANNEL-NAME] member", {
    requestId,
    channelId: channel.id,
    memberId: assignedMember.id,
    displayName: assignedMember.displayName,
  });

  desiredName = buildAssignedChannelName(
    assignment.serviceKind,
    assignedMember.displayName,
  );

  console.log("[CHANNEL-NAME] desired", {
    requestId,
    channelId: channel.id,
    currentName: channel.name,
    desiredName,
  });

  return { desiredName, requestId };
}

function scheduleChannelNameSync(
  state: ChannelNameSyncState,
  reason: "debounce" | "state-changed",
): void {
  if (state.running || state.timer) {
    return;
  }

  console.log("[CHANNEL-NAME] debounced", {
    requestId: state.latestRequestId,
    channelId: state.channel.id,
    delayMs: CHANNEL_NAME_DEBOUNCE_MS,
    reason,
  });

  state.timer = setTimeout(() => {
    state.timer = undefined;
    void runChannelNameSync(state).catch((error: unknown) => {
      logChannelNameError(state.channel.id, state.latestRequestId, error);
      state.running = false;
      channelNameSyncStates.delete(state.channel.id);
    });
  }, CHANNEL_NAME_DEBOUNCE_MS);
}

async function runChannelNameSync(state: ChannelNameSyncState): Promise<void> {
  if (state.running) {
    return;
  }

  state.running = true;
  state.dirty = false;
  const requestId = state.latestRequestId;

  console.log("[CHANNEL-NAME] sync-start", {
    requestId,
    channelId: state.channel.id,
  });

  let renameFailed = false;

  try {
    const desired = await resolveDesiredChannelName(state, requestId);
    if (!desired) {
      return;
    }

    if (state.dirty) {
      console.log("[CHANNEL-NAME] sync-needed-again", {
        requestId: state.latestRequestId,
        channelId: state.channel.id,
        reason: "state-changed-before-rename",
      });
      return;
    }

    if (state.channel.name === desired.desiredName) {
      console.log("[CHANNEL-NAME] applied", {
        requestId,
        channelId: state.channel.id,
        finalName: state.channel.name,
        changed: false,
      });
      return;
    }

    console.log("[CHANNEL-NAME] applying", {
      requestId,
      channelId: state.channel.id,
      desiredName: desired.desiredName,
    });
    const renameStartedAt = Date.now();
    const pendingLog = setTimeout(() => {
      console.warn("[CHANNEL-NAME] applying-pending", {
        requestId,
        channelId: state.channel.id,
        desiredName: desired.desiredName,
        elapsedMs: Date.now() - renameStartedAt,
      });
    }, 5_000);

    try {
      const updatedChannel = await state.channel.setName(
        desired.desiredName,
        "Sincronização do responsável ou área do atendimento",
      );
      console.log("[CHANNEL-NAME] applied", {
        requestId,
        channelId: state.channel.id,
        finalName: updatedChannel.name,
        changed: true,
      });
    } catch (error) {
      logChannelNameError(state.channel.id, requestId, error);
      renameFailed = true;
    } finally {
      clearTimeout(pendingLog);
    }

    if (renameFailed) {
      return;
    }

    state.dirty = false;
    const latestRequestId = state.latestRequestId;
    const latestDesired = await resolveDesiredChannelName(state, latestRequestId);
    if (latestDesired && state.channel.name !== latestDesired.desiredName) {
      state.dirty = true;
      console.log("[CHANNEL-NAME] sync-needed-again", {
        requestId: latestRequestId,
        channelId: state.channel.id,
        currentName: state.channel.name,
        desiredName: latestDesired.desiredName,
        reason: "state-changed-during-rename",
      });
    }
  } finally {
    state.running = false;

    if (state.dirty) {
      scheduleChannelNameSync(state, "state-changed");
    } else if (!state.timer && channelNameSyncStates.get(state.channel.id) === state) {
      channelNameSyncStates.delete(state.channel.id);
    }
  }
}

export function requestServiceChannelNameSync(channel: TextChannel): void {
  const requestId = ++channelNameRequestSequence;
  const requestedAssignment = serviceAssignmentStore.getByChannelId(channel.id);
  let state = channelNameSyncStates.get(channel.id);

  if (!state) {
    state = {
      channel,
      dirty: true,
      running: false,
      timer: undefined,
      latestRequestId: requestId,
    };
    channelNameSyncStates.set(channel.id, state);
  } else {
    state.channel = channel;
    state.dirty = true;
    state.latestRequestId = requestId;
  }

  console.log("[CHANNEL-NAME] requested", {
    requestId,
    channelId: channel.id,
    type: requestedAssignment?.serviceKind ?? null,
    renameInProgress: state.running,
    debounceScheduled: state.timer !== undefined,
  });

  if (state.running) {
    console.log("[CHANNEL-NAME] sync-needed-again", {
      requestId,
      channelId: channel.id,
      reason: "rename-in-progress",
    });
    return;
  }

  scheduleChannelNameSync(state, "debounce");
}

export function isServiceAssignmentButtonCustomId(customId: string): boolean {
  return Object.values(buttonIds).some(
    (ids) => customId === ids.claim || customId === ids.route,
  );
}

export function isServiceAreaSelectCustomId(customId: string): boolean {
  return parseAreaSelectCustomId(customId) !== undefined;
}

export function isServiceRoutePageButtonCustomId(customId: string): boolean {
  return parseAreaPageCustomId(customId) !== undefined;
}

function getButtonAction(
  customId: string,
): { serviceKind: ServiceKind; action: "claim" | "route" } | undefined {
  for (const serviceKind of Object.keys(buttonIds) as ServiceKind[]) {
    if (customId === buttonIds[serviceKind].claim) {
      return { serviceKind, action: "claim" };
    }

    if (customId === buttonIds[serviceKind].route) {
      return { serviceKind, action: "route" };
    }
  }

  return undefined;
}

async function claimService(
  interaction: ButtonInteraction<"cached">,
  channel: TextChannel,
  serviceKind: ServiceKind,
): Promise<void> {
  logAssignmentStage("claim:start", interaction, serviceKind);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  logAssignmentStage("claim:deferred", interaction, serviceKind);

  const claimOutcome = await enqueueServiceAction(channel.id, async () => {
    const assignment = serviceAssignmentStore.getByChannelId(channel.id);
    const validationError = validateStoredService(
      assignment,
      interaction.guildId,
      channel.id,
      serviceKind,
      interaction.message.id,
    );

    if (validationError) {
      return { error: validationError };
    }

    if (assignment?.isClosing) {
      return { error: "❌ Este atendimento já está em processo de fechamento." };
    }

    if (!hasAssignmentPermissions(channel, interaction.client.user.id)) {
      return {
        error: "❌ Não possuo as permissões necessárias para renomear e atualizar este atendimento.",
      };
    }

    if (assignment && !canClaimService(interaction.member, assignment)) {
      return {
        error:
          `❌ Este atendimento está encaminhado para <@&${assignment.assignedRoleId}>.\n` +
          "Você precisa pertencer a essa área para assumi-lo.",
      };
    }

    const claimResult = assignment?.ticketType === "denuncia"
      ? await claimDenunciaServiceAndRefreshLocked(
          channel.id,
          interaction.user.id,
          assignment.assignedRoleId,
          {
            fetchMessage: async (_guildId, _channelId, messageId) => {
              if (messageId === interaction.message.id) return interaction.message;
              return channel.messages.fetch(messageId).catch(() => undefined);
            },
          },
        )
      : serviceAssignmentStore.claim(
          channel.id,
          interaction.user.id,
          assignment?.assignedRoleId ?? null,
        );

    if (!claimResult.changed) {
      if (claimResult.assignment.assignedStaffId) {
        return {
          error:
            `❌ Este atendimento acabou de ser assumido por ` +
            `<@${claimResult.assignment.assignedStaffId}>.`,
        };
      }

      return {
        error: "❌ A área deste atendimento foi alterada. Tente assumir novamente.",
      };
    }

    console.log("[ASSIGNMENT]", {
      action: claimResult.assignment.assignedRoleId ? "re-claim" : "claim",
      channelId: channel.id,
      type: serviceKind,
      userId: interaction.user.id,
      roleId: claimResult.assignment.assignedRoleId,
      previousStaffId: null,
      newStaffId: interaction.user.id,
    });

    const refreshedDenuncia = claimResult.assignment.ticketType === "denuncia";
    if (refreshedDenuncia) {
      logDenunciaRefreshFailure(
        "claim",
        claimResult.assignment,
        "refresh" in claimResult
          ? claimResult.refresh as DenunciaServiceMessageRefreshResult | undefined
          : undefined,
        "refreshError" in claimResult ? claimResult.refreshError : undefined,
      );
    }
    const denunciaRefreshFailed = refreshedDenuncia && (
      !("refresh" in claimResult) ||
      ("refreshError" in claimResult && Boolean(claimResult.refreshError)) ||
      !isSuccessfulDenunciaRefresh(claimResult.refresh)
    );

    return { error: undefined, refreshedDenuncia, denunciaRefreshFailed };
  });

  logAssignmentStage("claim:sqlite", interaction, serviceKind);

  if (claimOutcome.error) {
    await interaction.editReply({
      content: claimOutcome.error,
      allowedMentions: { parse: [] },
    });
    return;
  }

  await finishMutationReply(
    interaction,
    serviceKind,
    "claim:reply",
    "✅ Você assumiu este atendimento.",
  );
  requestServiceChannelNameSync(channel);

  const visualErrors: string[] = [];
  if (
    "denunciaRefreshFailed" in claimOutcome &&
    claimOutcome.denunciaRefreshFailed
  ) {
    visualErrors.push("atualizar os botões");
  }

  if (!("refreshedDenuncia" in claimOutcome && claimOutcome.refreshedDenuncia)) {
    logAssignmentStage("claim:message-update", interaction, serviceKind);
    try {
      const currentAssignment = serviceAssignmentStore.getByChannelId(channel.id);
      if (!currentAssignment) {
        throw new Error("Atendimento não encontrado ao atualizar a mensagem principal.");
      }

      await updateServiceMainMessage(
        interaction.message,
        currentAssignment,
        serviceKind,
      );
    } catch (error) {
      visualErrors.push("atualizar os botões");
      console.error(`[Atendimento:${channel.id}] Falha ao atualizar botões após assumir:`, error);
    }
  }

  logAssignmentStage("claim:notification", interaction, serviceKind);
  try {
    await channel.send({
      content: `✅ Este atendimento foi assumido por <@${interaction.user.id}>.`,
      allowedMentions: { users: [interaction.user.id] },
    });
  } catch (error) {
    visualErrors.push("enviar a confirmação no canal");
    console.error(`[Atendimento:${channel.id}] Falha ao confirmar responsável no canal:`, error);
  }

  if (visualErrors.length > 0) {
    try {
      await interaction.followUp({
        content:
          `⚠️ A responsabilidade foi salva, mas não foi possível ${visualErrors.join(" e ")}.`,
        flags: MessageFlags.Ephemeral,
      });
    } catch (error) {
      console.error(`[ASSIGNMENT] claim:warning-reply:error`, {
        channelId: channel.id,
        type: serviceKind,
        userId: interaction.user.id,
        error,
      });
    }
  }
}

export async function requestRoute(
  interaction: ButtonInteraction<"cached">,
  channel: TextChannel,
  serviceKind: ServiceKind,
  routingRoles: readonly RoutingRoleOption[] = SERVICE_ROUTING_ROLES,
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const validationError = await enqueueServiceAction(channel.id, () => {
    const assignment = serviceAssignmentStore.getByChannelId(channel.id);
    const storedServiceError = validateStoredService(
      assignment,
      interaction.guildId,
      channel.id,
      serviceKind,
      interaction.message.id,
    );

    if (storedServiceError) {
      return storedServiceError;
    }

    if (assignment?.isClosing) {
      return "❌ Este atendimento já está em processo de fechamento.";
    }

    if (!assignment?.assignedStaffId) {
      return "❌ Este atendimento ainda não possui responsável. Assuma-o antes de encaminhar.";
    }

    if (assignment.assignedStaffId !== interaction.user.id) {
      return (
        `❌ Este atendimento está sendo atendido por <@${assignment.assignedStaffId}>. ` +
        "Somente ele pode fechá-lo ou encaminhá-lo."
      );
    }

    return undefined;
  });

  if (validationError) {
    await interaction.editReply({
      content: validationError,
      allowedMentions: { parse: [] },
    });
    return;
  }

  const components = buildServiceRoutingComponents(
    routingRoles,
    serviceKind,
    channel.id,
    interaction.user.id,
  );
  if (components.length === 0) {
    await interaction.editReply({
      content:
        "❌ O encaminhamento não está disponível porque nenhuma equipe foi configurada para recebê-lo.",
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  await interaction.editReply({
    content: "Selecione a área que receberá este atendimento:",
    components,
  });
}

export async function handleServiceRoutePageButton(
  interaction: ButtonInteraction,
): Promise<void> {
  const pageData = parseAreaPageCustomId(interaction.customId);
  if (!pageData) return;

  if (
    !interaction.inCachedGuild() ||
    interaction.channel?.type !== ChannelType.GuildText ||
    interaction.channel.id !== pageData.channelId
  ) {
    await interaction.reply({
      content: "❌ Esta página não pertence a um atendimento válido.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (
    interaction.user.id !== pageData.initiatingStaffId ||
    interaction.user.bot ||
    !canManageTickets(interaction.member)
  ) {
    await interaction.reply({
      content: "❌ Somente o staff que iniciou este encaminhamento pode navegar pelas equipes.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferUpdate();
  const channel = interaction.channel;
  const validationError = await enqueueServiceAction(channel.id, () => {
    const assignment = serviceAssignmentStore.getByChannelId(channel.id);
    const storedServiceError = validateStoredService(
      assignment,
      interaction.guildId,
      channel.id,
      pageData.serviceKind,
    );
    if (storedServiceError) return storedServiceError;
    if (assignment?.isClosing) return "❌ Este atendimento já está em processo de fechamento.";
    if (assignment?.assignedStaffId !== interaction.user.id) {
      return "❌ Você não é mais o responsável por este atendimento.";
    }
    return undefined;
  });
  if (validationError) {
    await interaction.editReply({ content: validationError, components: [] });
    return;
  }

  await interaction.editReply({
    content: "Selecione a área que receberá este atendimento:",
    components: buildServiceRoutingComponents(
      SERVICE_ROUTING_ROLES,
      pageData.serviceKind,
      pageData.channelId,
      pageData.initiatingStaffId,
      pageData.page,
    ),
  });
}

export async function handleServiceAssignmentButton(
  interaction: ButtonInteraction,
): Promise<void> {
  const actionData = getButtonAction(interaction.customId);
  if (!actionData) {
    return;
  }

  if (!interaction.inCachedGuild() || interaction.channel?.type !== ChannelType.GuildText) {
    await interaction.reply({
      content: "❌ Esta ação só pode ser utilizada em um atendimento no servidor.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.user.bot || !canManageTickets(interaction.member)) {
    await interaction.reply({
      content: "❌ Apenas membros autorizados da Staff podem executar esta ação.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const channel = interaction.channel;
  if (actionData.action === "claim") {
    await claimService(interaction, channel, actionData.serviceKind);
    return;
  }

  await requestRoute(interaction, channel, actionData.serviceKind);
}

export async function handleServiceAreaSelect(
  interaction: StringSelectMenuInteraction,
): Promise<void> {
  const selectData = parseAreaSelectCustomId(interaction.customId);
  if (!selectData) {
    return;
  }

  if (!interaction.inCachedGuild() || interaction.channel?.type !== ChannelType.GuildText) {
    await interaction.reply({
      content: "❌ Este encaminhamento não pertence a um atendimento válido.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (
    interaction.user.id !== selectData.initiatingStaffId ||
    interaction.user.bot ||
    !canManageTickets(interaction.member)
  ) {
    await interaction.reply({
      content: "❌ Somente o staff que iniciou este encaminhamento pode concluir a seleção.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  logAssignmentStage("route:start", interaction, selectData.serviceKind);
  await interaction.deferUpdate();
  logAssignmentStage("route:deferred", interaction, selectData.serviceKind);

  const selectedRoleId = interaction.values[0];
  if (!selectedRoleId) {
    await interaction.editReply({ content: "❌ Nenhuma área foi selecionada." });
    return;
  }

  if (!allowedRoutingRoleIds.has(selectedRoleId)) {
    await interaction.editReply({
      content: "❌ A área selecionada não está autorizada para encaminhamentos.",
      components: [],
    });
    return;
  }

  const selectedRole = await interaction.guild.roles.fetch(selectedRoleId).catch(() => null);
  if (!selectedRole) {
    await interaction.editReply({ content: "❌ O cargo selecionado não pertence mais ao servidor." });
    return;
  }

  if (selectedRole.id === interaction.guild.id) {
    await interaction.editReply({ content: "❌ O cargo @everyone não pode receber atendimentos." });
    return;
  }

  if (selectedRole.managed) {
    await interaction.editReply({
      content: "❌ Cargos gerenciados por integrações ou bots não podem receber atendimentos.",
    });
    return;
  }

  const channel = interaction.channel;
  const routeOutcome = await enqueueServiceAction<RouteOutcome>(channel.id, async () => {
    const assignment = serviceAssignmentStore.getByChannelId(channel.id);
    const validationError = validateStoredService(
      assignment,
      interaction.guildId,
      channel.id,
      selectData.serviceKind,
    );

    if (validationError) {
      return { routed: false, error: validationError, removeComponents: true };
    }

    if (assignment?.isClosing) {
      return {
        routed: false,
        error: "❌ Este atendimento já está em processo de fechamento.",
        removeComponents: true,
      };
    }

    if (!assignment?.assignedStaffId) {
      return {
        routed: false,
        error: "❌ Este atendimento não possui mais um responsável.",
        removeComponents: true,
      };
    }

    if (assignment.assignedStaffId !== interaction.user.id) {
      return {
        routed: false,
        error:
          `❌ Este atendimento está sendo atendido por <@${assignment.assignedStaffId}>. ` +
          "Somente ele pode fechá-lo ou encaminhá-lo.",
        removeComponents: true,
      };
    }

    if (!hasAssignmentPermissions(channel, interaction.client.user.id)) {
      return {
        routed: false,
        error: "❌ Não possuo as permissões necessárias para encaminhar este atendimento.",
        removeComponents: true,
      };
    }

    const routeResult = assignment?.ticketType === "denuncia"
      ? await routeDenunciaServiceAndRefreshLocked(
          channel.id,
          interaction.user.id,
          selectedRole.id,
          {
            fetchMessage: async (_guildId, _channelId, messageId) =>
              channel.messages.fetch(messageId).catch(() => undefined),
          },
        )
      : serviceAssignmentStore.routeToRole(
          channel.id,
          interaction.user.id,
          selectedRole.id,
        );

    if (!routeResult.changed) {
      const currentStaffId = routeResult.assignment.assignedStaffId;
      return {
        routed: false,
        error: currentStaffId
          ? `❌ A responsabilidade foi alterada simultaneamente para <@${currentStaffId}>.`
          : "❌ Este atendimento já foi encaminhado por outra interação.",
        removeComponents: true,
      };
    }

    console.log("[ASSIGNMENT]", {
      action: "route",
      channelId: channel.id,
      type: selectData.serviceKind,
      userId: interaction.user.id,
      roleId: selectedRole.id,
      previousStaffId: interaction.user.id,
      newStaffId: null,
    });

    const refreshedDenuncia = routeResult.assignment.ticketType === "denuncia";
    if (refreshedDenuncia) {
      logDenunciaRefreshFailure(
        "route",
        routeResult.assignment,
        "refresh" in routeResult
          ? routeResult.refresh as DenunciaServiceMessageRefreshResult | undefined
          : undefined,
        "refreshError" in routeResult ? routeResult.refreshError : undefined,
      );
    }
    const denunciaRefreshFailed = refreshedDenuncia && (
      !("refresh" in routeResult) ||
      ("refreshError" in routeResult && Boolean(routeResult.refreshError)) ||
      !isSuccessfulDenunciaRefresh(routeResult.refresh)
    );

    return {
      routed: true,
      mainMessageId: routeResult.assignment.mainMessageId,
      previousStaffId: interaction.user.id,
      previousRoleId: routeResult.previousRoleId,
      previousRoleOverwriteCreated: routeResult.previousRoleOverwriteCreated,
      refreshedDenuncia,
      denunciaRefreshFailed,
    };
  });

  logAssignmentStage(
    "route:sqlite",
    interaction,
    selectData.serviceKind,
    selectedRole.id,
  );

  if (!routeOutcome.routed) {
    await interaction.editReply({
      content: routeOutcome.error,
      components: routeOutcome.removeComponents ? [] : undefined,
      allowedMentions: { parse: [] },
    });
    return;
  }

  await finishMutationReply(
    interaction,
    selectData.serviceKind,
    "route:reply",
    `✅ Atendimento encaminhado para <@&${selectedRole.id}>.`,
    selectedRole.id,
  );

  const visualErrors: string[] = [];
  if (routeOutcome.denunciaRefreshFailed) {
    visualErrors.push("reativar o botão Assumir");
  }
  let selectedRoleOverwriteReady = false;
  const selectedRoleOverwriteExisted = channel.permissionOverwrites.cache.has(selectedRole.id);

  logAssignmentStage("route:overwrite-edit", interaction, selectData.serviceKind, selectedRole.id);
  try {
    await channel.permissionOverwrites.edit(
      selectedRole,
      {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
      },
      { reason: `Atendimento encaminhado por ${interaction.user.tag}` },
    );
    selectedRoleOverwriteReady = true;

    if (!selectedRoleOverwriteExisted) {
      await enqueueServiceAction(channel.id, () => {
        serviceAssignmentStore.markRoleOverwriteCreated(channel.id, selectedRole.id);
      });
    }
  } catch (error) {
    visualErrors.push("configurar o acesso da área");
    console.error(`[Atendimento:${channel.id}] Falha ao configurar área encaminhada:`, error);
  }

  if (
    selectedRoleOverwriteReady &&
    routeOutcome.previousRoleId &&
    routeOutcome.previousRoleId !== selectedRole.id &&
    routeOutcome.previousRoleOverwriteCreated
  ) {
    logAssignmentStage(
      "route:overwrite-delete",
      interaction,
      selectData.serviceKind,
      routeOutcome.previousRoleId,
    );
    try {
      await channel.permissionOverwrites.delete(
        routeOutcome.previousRoleId,
        `Atendimento removido da área anterior por ${interaction.user.tag}`,
      );
    } catch (error) {
      visualErrors.push("remover o acesso da área anterior");
      console.error(`[Atendimento:${channel.id}] Falha ao remover área anterior:`, error);
    }
  }

  if (!routeOutcome.refreshedDenuncia) {
    logAssignmentStage("route:message-update", interaction, selectData.serviceKind, selectedRole.id);
    try {
      const mainMessage = await channel.messages.fetch(routeOutcome.mainMessageId);
      const currentAssignment = serviceAssignmentStore.getByChannelId(channel.id);
      if (!currentAssignment) {
        throw new Error("Atendimento não encontrado ao atualizar a mensagem principal.");
      }

      await updateServiceMainMessage(
        mainMessage,
        currentAssignment,
        selectData.serviceKind,
      );
    } catch (error) {
      visualErrors.push("reativar o botão Assumir");
      console.error(`[Atendimento:${channel.id}] Falha ao atualizar botões após encaminhamento:`, error);
    }
  }

  logAssignmentStage("route:notification", interaction, selectData.serviceKind, selectedRole.id);
  try {
    await channel.send({
      content:
        `<@${routeOutcome.previousStaffId}> encaminhou este atendimento para ` +
        `<@&${selectedRole.id}>.`,
      allowedMentions: {
        users: [routeOutcome.previousStaffId],
        roles: [selectedRole.id],
      },
    });
  } catch (error) {
    visualErrors.push("anunciar o encaminhamento");
    console.error(`[Atendimento:${channel.id}] Falha ao anunciar encaminhamento:`, error);
  }

  if (visualErrors.length > 0) {
    try {
      await interaction.followUp({
        content:
          `⚠️ A área foi salva, mas não foi possível ${visualErrors.join(" e ")}.`,
        flags: MessageFlags.Ephemeral,
      });
    } catch (error) {
      console.error(`[ASSIGNMENT] route:warning-reply:error`, {
        channelId: channel.id,
        type: selectData.serviceKind,
        userId: interaction.user.id,
        roleId: selectedRole.id,
        error,
      });
    }
  }
}
