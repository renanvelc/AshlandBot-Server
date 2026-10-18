import {
  ComponentType,
  MessageFlags,
} from "discord.js";
import type { DenunciaEvidenceStore } from "../data/denunciaEvidenceStore.js";
import { denunciaEvidenceStore } from "../data/denunciaEvidenceStore.js";
import type {
  AssignmentMutationResult,
  RouteToRoleResult,
  ServiceAssignment,
} from "../data/serviceAssignmentStore.js";
import { serviceAssignmentStore } from "../data/serviceAssignmentStore.js";
import { buildDenunciaServiceMessage } from "../utils/denunciaServiceView.js";
import {
  buildServiceActionRow,
  buildServiceStateEmbeds,
} from "../utils/serviceLegacyView.js";
import {
  loadDenunciaServiceSnapshot,
  type LegacyDenunciaEmbedLike,
} from "./denunciaServiceSnapshot.js";
import { enqueueServiceAction } from "./serviceActionQueue.js";

const LEGACY_BUTTON_IDS = new Set([
  "ticket_claim",
  "ticket_transfer",
  "ticket_close",
]);
const PREVIOUS_BUTTON_IDS = new Set([
  "ticket_claim",
  "ticket_transfer",
  "ticket_notify",
  "ticket_close",
]);
const CURRENT_BUTTON_IDS = new Set([
  "ticket_claim",
  "ticket_transfer",
  "ticket_notify",
  "ticket_add_player",
  "ticket_close",
]);

export interface DenunciaServiceMessageLike {
  content?: string | null;
  flags: { has(flag: MessageFlags): boolean };
  embeds: readonly LegacyDenunciaEmbedLike[];
  components: readonly unknown[];
  edit(options: object): Promise<unknown>;
}

type AssignmentStore = Pick<
  typeof serviceAssignmentStore,
  "getByChannelId"
>;
type AssignmentMutationStore = AssignmentStore & Pick<
  typeof serviceAssignmentStore,
  "claim" | "routeToRole"
>;
type ReportStore = Pick<
  DenunciaEvidenceStore,
  "getReportById" | "getReportByChannelId" | "importLegacySnapshot"
>;

export interface DenunciaServiceMessageRefreshDependencies {
  assignmentStore?: AssignmentStore;
  reportStore?: ReportStore;
  operation?: DenunciaServiceRefreshOperation;
  fetchMessage: (
    guildId: string,
    channelId: string,
    messageId: string,
  ) => Promise<DenunciaServiceMessageLike | undefined>;
}

export interface DenunciaServiceMutationRefreshDependencies
  extends Omit<DenunciaServiceMessageRefreshDependencies, "assignmentStore"> {
  assignmentStore?: AssignmentMutationStore;
}

export interface DenunciaClaimRefreshResult extends AssignmentMutationResult {
  refresh?: DenunciaServiceMessageRefreshResult;
  refreshError?: unknown;
}

export interface DenunciaRouteRefreshResult extends RouteToRoleResult {
  refresh?: DenunciaServiceMessageRefreshResult;
  refreshError?: unknown;
}

export type DenunciaServiceMessageKind =
  | "v1"
  | "v2"
  | "intermediate"
  | "unexpected";

export type DenunciaServiceRefreshOperation =
  | "claim"
  | "route"
  | "status"
  | "refresh";

export type DenunciaServiceRefreshStage =
  | "snapshot"
  | "fetch"
  | "detection"
  | "legacy_import"
  | "clear_v1"
  | "apply_v2"
  | "fallback_v1";

export type DenunciaServiceSnapshotSource =
  | "unknown"
  | "structured"
  | "legacy_import"
  | "legacy_imported"
  | "legacy_fallback";

export interface DenunciaServiceRefreshErrorContext {
  operation: DenunciaServiceRefreshOperation;
  channelId: string;
  reportId: string | null;
  mainMessageId: string | null;
  stage: DenunciaServiceRefreshStage;
  snapshotSource: DenunciaServiceSnapshotSource;
  messageKind: DenunciaServiceMessageKind | "unknown";
}

export class DenunciaServiceRefreshError extends Error {
  readonly originalError: unknown;

  constructor(
    readonly context: DenunciaServiceRefreshErrorContext,
    originalError: unknown,
  ) {
    super(
      originalError instanceof Error
        ? originalError.message
        : String(originalError),
    );
    this.name = "DenunciaServiceRefreshError";
    this.originalError = originalError;
  }
}

function errorRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object"
    ? value as Record<string, unknown>
    : undefined;
}

function safeDiscordRawError(value: unknown): Record<string, unknown> | undefined {
  const raw = errorRecord(value);
  if (!raw) return undefined;
  return {
    ...(typeof raw.code === "string" || typeof raw.code === "number"
      ? { code: raw.code }
      : {}),
    ...(typeof raw.message === "string" ? { message: raw.message } : {}),
    ...(raw.errors && typeof raw.errors === "object" ? { errors: raw.errors } : {}),
  };
}

export function denunciaServiceRefreshErrorMetadata(
  error: unknown,
): Record<string, unknown> {
  const refreshError = error instanceof DenunciaServiceRefreshError
    ? error
    : undefined;
  const originalError = refreshError?.originalError ?? error;
  const record = errorRecord(originalError);
  const rawError = safeDiscordRawError(record?.rawError);

  return {
    operation: refreshError?.context.operation ?? "refresh",
    channelId: refreshError?.context.channelId ?? null,
    reportId: refreshError?.context.reportId ?? null,
    mainMessageId: refreshError?.context.mainMessageId ?? null,
    stage: refreshError?.context.stage ?? "snapshot",
    snapshotSource: refreshError?.context.snapshotSource ?? "unknown",
    messageKind: refreshError?.context.messageKind ?? "unknown",
    errorName: originalError instanceof Error
      ? originalError.name
      : typeof originalError,
    errorMessage: originalError instanceof Error
      ? originalError.message
      : String(originalError),
    ...(typeof record?.code === "string" || typeof record?.code === "number"
      ? { discordCode: record.code }
      : {}),
    ...(typeof record?.status === "number"
      ? { discordStatus: record.status }
      : {}),
    ...(rawError ? { discordRawError: rawError } : {}),
  };
}

export type DenunciaServiceMessageRefreshResult =
  | { kind: "updated_v2"; converted: boolean }
  | { kind: "updated_v1_fallback" }
  | { kind: "skipped_closing" }
  | { kind: "not_found"; resource: "assignment" | "message" }
  | { kind: "invalid_snapshot" }
  | { kind: "incompatible_message" };

function componentData(component: unknown): Record<string, unknown> | undefined {
  if (!component || typeof component !== "object") return undefined;
  const serializable = component as { toJSON?: () => unknown };
  const data = typeof serializable.toJSON === "function"
    ? serializable.toJSON()
    : component;
  return data && typeof data === "object"
    ? data as Record<string, unknown>
    : undefined;
}

function collectCustomIds(component: unknown): string[] {
  const data = componentData(component);
  if (!data) return [];
  const own = typeof data.custom_id === "string" ? [data.custom_id] : [];
  const children = Array.isArray(data.components)
    ? data.components.flatMap(collectCustomIds)
    : [];
  return [...own, ...children];
}

function hasExpectedButtons(components: readonly unknown[]): boolean {
  const ids = new Set(components.flatMap(collectCustomIds));
  const matches = (expected: ReadonlySet<string>) =>
    ids.size === expected.size && [...expected].every((id) => ids.has(id));
  return matches(LEGACY_BUTTON_IDS) ||
    matches(PREVIOUS_BUTTON_IDS) ||
    matches(CURRENT_BUTTON_IDS);
}

export function detectDenunciaServiceMessageKind(
  message: DenunciaServiceMessageLike,
): DenunciaServiceMessageKind {
  const isV2 = message.flags.has(MessageFlags.IsComponentsV2);
  const hasContainer = message.components.some(
    (component) => componentData(component)?.type === ComponentType.Container,
  );

  if (
    isV2 &&
    message.embeds.length === 0 &&
    hasContainer &&
    hasExpectedButtons(message.components)
  ) {
    return "v2";
  }

  if (
    !isV2 &&
    message.embeds.some((embed) => embed.title === "Nova Denúncia") &&
    hasExpectedButtons(message.components)
  ) {
    return "v1";
  }

  if (
    !isV2 &&
    message.embeds.length === 0 &&
    message.components.length === 0 &&
    !message.content
  ) {
    return "intermediate";
  }

  return "unexpected";
}

function isDenunciaAssignment(
  assignment: ServiceAssignment | undefined,
): assignment is ServiceAssignment {
  return assignment?.serviceKind === "ticket" && assignment.ticketType === "denuncia";
}

export async function refreshDenunciaServiceMessageLocked(
  channelId: string,
  dependencies: DenunciaServiceMessageRefreshDependencies,
): Promise<DenunciaServiceMessageRefreshResult> {
  const assignments = dependencies.assignmentStore ?? serviceAssignmentStore;
  const reports = dependencies.reportStore ?? denunciaEvidenceStore;
  const operation = dependencies.operation ?? "refresh";
  let reportId: string | null = null;
  let mainMessageId: string | null = null;
  let snapshotSource: DenunciaServiceSnapshotSource = "unknown";
  let messageKind: DenunciaServiceMessageKind | "unknown" = "unknown";
  const failure = (
    stage: DenunciaServiceRefreshStage,
    originalError: unknown,
  ): DenunciaServiceRefreshError => {
    if (originalError instanceof DenunciaServiceRefreshError) return originalError;
    return new DenunciaServiceRefreshError({
      operation,
      channelId,
      reportId,
      mainMessageId,
      stage,
      snapshotSource,
      messageKind,
    }, originalError);
  };
  const runStage = async <T>(
    stage: DenunciaServiceRefreshStage,
    task: () => Promise<T> | T,
  ): Promise<T> => {
    try {
      return await task();
    } catch (error) {
      throw failure(stage, error);
    }
  };

  const initialAssignment = await runStage(
    "snapshot",
    () => assignments.getByChannelId(channelId),
  );
  if (!isDenunciaAssignment(initialAssignment)) {
    return { kind: "not_found", resource: "assignment" };
  }
  reportId = initialAssignment.denunciaReportId;
  mainMessageId = initialAssignment.mainMessageId;
  if (initialAssignment.isClosing) return { kind: "skipped_closing" };

  let cachedMessage: DenunciaServiceMessageLike | undefined;
  const fetchMessage = async (
    guildId: string,
    requestedChannelId: string,
    messageId: string,
  ): Promise<DenunciaServiceMessageLike | undefined> => {
    if (!cachedMessage) {
      cachedMessage = await runStage(
        "fetch",
        () => dependencies.fetchMessage(guildId, requestedChannelId, messageId),
      );
    }
    return cachedMessage;
  };

  const instrumentedReports: ReportStore = {
    getReportById: (requestedReportId) => reports.getReportById(requestedReportId),
    getReportByChannelId: (requestedChannelId) =>
      reports.getReportByChannelId(requestedChannelId),
    importLegacySnapshot: (input) => {
      snapshotSource = "legacy_import";
      try {
        return reports.importLegacySnapshot(input);
      } catch (error) {
        throw failure("legacy_import", error);
      }
    },
  };
  const snapshotResult = await runStage(
    "snapshot",
    () => loadDenunciaServiceSnapshot(channelId, {
      assignmentStore: assignments,
      reportStore: instrumentedReports,
      fetchMessage,
    }),
  );
  snapshotSource = snapshotResult.kind === "ready"
    ? snapshotResult.source === "structured" ? "structured" : "legacy_imported"
    : snapshotResult.kind === "fallback_v1"
      ? "legacy_fallback"
      : snapshotSource;
  if (snapshotResult.kind === "invalid") {
    throw failure(
      "snapshot",
      new Error(`Snapshot de denúncia inválido: ${snapshotResult.reason}.`),
    );
  }

  const assignment = await runStage(
    "snapshot",
    () => assignments.getByChannelId(channelId),
  );
  if (!isDenunciaAssignment(assignment)) {
    return { kind: "not_found", resource: "assignment" };
  }
  reportId = assignment.denunciaReportId;
  mainMessageId = assignment.mainMessageId;
  if (assignment.isClosing) return { kind: "skipped_closing" };

  const message = await fetchMessage(
    assignment.guildId,
    assignment.channelId,
    assignment.mainMessageId,
  );
  if (!message) {
    return { kind: "not_found", resource: "message" };
  }
  messageKind = await runStage(
    "detection",
    () => detectDenunciaServiceMessageKind(message),
  );

  if (snapshotResult.kind === "ready") {
    if (messageKind === "unexpected") {
      throw failure(
        "detection",
        new Error("Formato incompatível da mensagem principal da denúncia."),
      );
    }

    const payload = await runStage(
      "apply_v2",
      () => buildDenunciaServiceMessage(snapshotResult.snapshot),
    );
    if (messageKind === "v1") {
      await runStage(
        "clear_v1",
        () => message.edit({ ...payload, content: null, embeds: [] }),
      );
      return { kind: "updated_v2", converted: true };
    }

    await runStage("apply_v2", () => message.edit(payload));
    return {
      kind: "updated_v2",
      converted: messageKind === "intermediate",
    };
  }

  if (snapshotResult.kind === "fallback_v1") {
    if (messageKind !== "v1") {
      throw failure(
        "detection",
        new Error("Fallback legado exige uma mensagem V1 compatível."),
      );
    }
    await runStage("fallback_v1", () => message.edit({
        embeds: buildServiceStateEmbeds(message, assignment),
        components: [
          buildServiceActionRow("ticket", assignment.assignedStaffId !== null),
        ],
      }));
    return { kind: "updated_v1_fallback" };
  }

  return { kind: "invalid_snapshot" };
}

export async function refreshDenunciaServiceMessage(
  channelId: string,
  dependencies: DenunciaServiceMessageRefreshDependencies,
): Promise<DenunciaServiceMessageRefreshResult> {
  return enqueueServiceAction(
    channelId,
    () => refreshDenunciaServiceMessageLocked(channelId, dependencies),
  );
}

export async function claimDenunciaServiceAndRefreshLocked(
  channelId: string,
  staffUserId: string,
  expectedRoleId: string | null,
  dependencies: DenunciaServiceMutationRefreshDependencies,
): Promise<DenunciaClaimRefreshResult> {
  const assignments = dependencies.assignmentStore ?? serviceAssignmentStore;
  const result = assignments.claim(channelId, staffUserId, expectedRoleId);
  if (!result.changed) return result;

  try {
    return {
      ...result,
      refresh: await refreshDenunciaServiceMessageLocked(channelId, {
        ...dependencies,
        assignmentStore: assignments,
        operation: "claim",
      }),
    };
  } catch (refreshError) {
    return { ...result, refreshError };
  }
}

export async function routeDenunciaServiceAndRefreshLocked(
  channelId: string,
  currentStaffUserId: string,
  roleId: string,
  dependencies: DenunciaServiceMutationRefreshDependencies,
): Promise<DenunciaRouteRefreshResult> {
  const assignments = dependencies.assignmentStore ?? serviceAssignmentStore;
  const result = assignments.routeToRole(channelId, currentStaffUserId, roleId);
  if (!result.changed) return result;

  try {
    return {
      ...result,
      refresh: await refreshDenunciaServiceMessageLocked(channelId, {
        ...dependencies,
        assignmentStore: assignments,
        operation: "route",
      }),
    };
  } catch (refreshError) {
    return { ...result, refreshError };
  }
}
