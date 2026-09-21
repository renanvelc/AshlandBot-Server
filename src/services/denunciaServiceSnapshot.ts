import type {
  DenunciaEvidenceStore,
  DenunciaReport,
  ImportLegacyDenunciaSnapshotInput,
  ImportLegacyDenunciaSnapshotResult,
} from "../data/denunciaEvidenceStore.js";
import { denunciaEvidenceStore } from "../data/denunciaEvidenceStore.js";
import type {
  DenunciaReportStatus,
  ServiceAssignment,
} from "../data/serviceAssignmentStore.js";
import { serviceAssignmentStore } from "../data/serviceAssignmentStore.js";

const LEGACY_TITLE = "Nova Denúncia";
const INVOLVED_LABEL = "ID/nome dos envolvidos";
const APPROXIMATE_DATE_LABEL = "Data e horário aproximados";
const DESCRIPTION_LABEL = "Descrição clara do ocorrido";
const DESCRIPTION_CONTINUATION_PATTERN =
  /^Descrição clara do ocorrido \(continuação ([1-9]\d*)\)$/;

export interface DenunciaServiceSnapshot {
  reportId: string;
  guildId: string;
  channelId: string;
  mainMessageId: string;
  authorId: string;
  involved: string;
  approximateDate: string;
  description: string;
  reportStatus: DenunciaReportStatus;
  assignedStaffId: string | null;
  assignedRoleId: string | null;
}

export interface LegacyDenunciaEmbedField {
  name: string;
  value: string;
}

export interface LegacyDenunciaEmbedLike {
  title?: string | null;
  fields?: readonly LegacyDenunciaEmbedField[];
}

export interface LegacyDenunciaMessageLike {
  embeds: readonly LegacyDenunciaEmbedLike[];
}

export interface LegacyDenunciaImmutableData {
  involved: string;
  approximateDate: string;
  description: string;
}

export type LegacyDenunciaExtractionFailureReason =
  | "compatible_embed_not_found"
  | "ambiguous_embed"
  | "missing_involved"
  | "missing_approximate_date"
  | "missing_description"
  | "empty_value"
  | "duplicate_field"
  | "invalid_field_order"
  | "invalid_description_continuation";

export type LegacyDenunciaExtractionResult =
  | { kind: "extracted"; data: LegacyDenunciaImmutableData }
  | { kind: "not_importable"; reason: LegacyDenunciaExtractionFailureReason };

export type DenunciaServiceSnapshotFailureReason =
  | "assignment_not_found"
  | "assignment_not_denuncia"
  | "missing_report_id"
  | "missing_report_status"
  | "invalid_main_message_id"
  | "report_not_found"
  | "report_id_mismatch"
  | "channel_mismatch"
  | "guild_mismatch";

export type DenunciaServiceSnapshotFallbackReason =
  | "partial_snapshot"
  | "message_fetch_unavailable"
  | "message_not_found"
  | "legacy_not_importable"
  | "backfill_conflict";

export type DenunciaServiceSnapshotResult =
  | {
      kind: "ready";
      source: "structured" | "legacy_import";
      snapshot: DenunciaServiceSnapshot;
    }
  | {
      kind: "fallback_v1";
      reason: DenunciaServiceSnapshotFallbackReason;
      legacyReason?: LegacyDenunciaExtractionFailureReason;
    }
  | { kind: "invalid"; reason: DenunciaServiceSnapshotFailureReason };

type AssignmentReader = Pick<typeof serviceAssignmentStore, "getByChannelId">;
type ReportReader = Pick<
  DenunciaEvidenceStore,
  "getReportById" | "getReportByChannelId" | "importLegacySnapshot"
>;

export interface DenunciaServiceSnapshotDependencies {
  assignmentStore?: AssignmentReader;
  reportStore?: ReportReader;
  fetchMessage?: (
    guildId: string,
    channelId: string,
    messageId: string,
  ) => Promise<LegacyDenunciaMessageLike | undefined>;
}

function isUsableValue(value: string): boolean {
  const normalized = value.trim();
  return normalized.length > 0 &&
    normalized !== "Não informado" &&
    normalized !== "[Não informado]";
}

function matchingIndexes(
  fields: readonly LegacyDenunciaEmbedField[],
  label: string,
): number[] {
  return fields.flatMap((field, index) => field.name === label ? [index] : []);
}

export function extractLegacyDenunciaImmutableData(
  embeds: readonly LegacyDenunciaEmbedLike[],
): LegacyDenunciaExtractionResult {
  const compatible = embeds.filter((embed) => embed.title === LEGACY_TITLE);
  if (compatible.length === 0) {
    return { kind: "not_importable", reason: "compatible_embed_not_found" };
  }
  if (compatible.length > 1) {
    return { kind: "not_importable", reason: "ambiguous_embed" };
  }

  const fields = compatible[0].fields ?? [];
  const involvedIndexes = matchingIndexes(fields, INVOLVED_LABEL);
  const dateIndexes = matchingIndexes(fields, APPROXIMATE_DATE_LABEL);
  const descriptionIndexes = matchingIndexes(fields, DESCRIPTION_LABEL);
  const continuationEntries = fields.flatMap((field, index) => {
    const match = DESCRIPTION_CONTINUATION_PATTERN.exec(field.name);
    return match ? [{ index, part: Number(match[1]), value: field.value }] : [];
  });
  const malformedDescriptionLabels = fields.some((field) =>
    field.name.startsWith(`${DESCRIPTION_LABEL} (`) &&
    !DESCRIPTION_CONTINUATION_PATTERN.test(field.name),
  );

  if (involvedIndexes.length === 0) {
    return { kind: "not_importable", reason: "missing_involved" };
  }
  if (dateIndexes.length === 0) {
    return { kind: "not_importable", reason: "missing_approximate_date" };
  }
  if (descriptionIndexes.length === 0) {
    if (continuationEntries.length > 0 || malformedDescriptionLabels) {
      return { kind: "not_importable", reason: "invalid_description_continuation" };
    }
    return { kind: "not_importable", reason: "missing_description" };
  }
  if (
    involvedIndexes.length !== 1 ||
    dateIndexes.length !== 1 ||
    descriptionIndexes.length !== 1
  ) {
    return { kind: "not_importable", reason: "duplicate_field" };
  }

  const involvedIndex = involvedIndexes[0];
  const dateIndex = dateIndexes[0];
  const descriptionIndex = descriptionIndexes[0];
  if (!(involvedIndex < dateIndex && dateIndex < descriptionIndex)) {
    return { kind: "not_importable", reason: "invalid_field_order" };
  }

  if (malformedDescriptionLabels) {
    return { kind: "not_importable", reason: "invalid_description_continuation" };
  }

  const descriptionParts = [fields[descriptionIndex].value];
  for (let offset = 0; offset < continuationEntries.length; offset += 1) {
    const continuation = continuationEntries[offset];
    const expectedPart = offset + 2;
    if (
      continuation.part !== expectedPart ||
      continuation.index !== descriptionIndex + offset + 1
    ) {
      return { kind: "not_importable", reason: "invalid_description_continuation" };
    }
    descriptionParts.push(continuation.value);
  }

  const involved = fields[involvedIndex].value;
  const approximateDate = fields[dateIndex].value;
  const description = descriptionParts.join("");
  if (![involved, approximateDate, ...descriptionParts].every(isUsableValue)) {
    return { kind: "not_importable", reason: "empty_value" };
  }

  return {
    kind: "extracted",
    data: { involved, approximateDate, description },
  };
}

function completeSnapshot(
  assignment: ServiceAssignment,
  report: DenunciaReport & {
    involved: string;
    approximateDate: string;
    description: string;
  },
): DenunciaServiceSnapshot {
  return {
    reportId: report.reportId,
    guildId: report.guildId,
    channelId: report.ticketChannelId,
    mainMessageId: assignment.mainMessageId,
    authorId: report.authorId,
    involved: report.involved,
    approximateDate: report.approximateDate,
    description: report.description,
    reportStatus: assignment.denunciaReportStatus as DenunciaReportStatus,
    assignedStaffId: assignment.assignedStaffId,
    assignedRoleId: assignment.assignedRoleId,
  };
}

function hasCompleteImmutableData(report: DenunciaReport): report is DenunciaReport & {
  involved: string;
  approximateDate: string;
  description: string;
} {
  return report.involved !== null &&
    report.approximateDate !== null &&
    report.description !== null;
}

function backfillInput(
  assignment: ServiceAssignment,
  data: LegacyDenunciaImmutableData,
): ImportLegacyDenunciaSnapshotInput {
  return {
    reportId: assignment.denunciaReportId as string,
    ticketChannelId: assignment.channelId,
    guildId: assignment.guildId,
    ...data,
  };
}

function backfillSucceeded(
  result: ImportLegacyDenunciaSnapshotResult,
): boolean {
  return result.kind === "imported" || result.kind === "already_present";
}

export async function loadDenunciaServiceSnapshot(
  channelId: string,
  dependencies: DenunciaServiceSnapshotDependencies = {},
): Promise<DenunciaServiceSnapshotResult> {
  const assignments = dependencies.assignmentStore ?? serviceAssignmentStore;
  const reports = dependencies.reportStore ?? denunciaEvidenceStore;
  const assignment = assignments.getByChannelId(channelId);

  if (!assignment) return { kind: "invalid", reason: "assignment_not_found" };
  if (assignment.serviceKind !== "ticket" || assignment.ticketType !== "denuncia") {
    return { kind: "invalid", reason: "assignment_not_denuncia" };
  }
  if (!assignment.denunciaReportId) {
    return { kind: "invalid", reason: "missing_report_id" };
  }
  if (!assignment.denunciaReportStatus) {
    return { kind: "invalid", reason: "missing_report_status" };
  }
  if (!assignment.mainMessageId.trim()) {
    return { kind: "invalid", reason: "invalid_main_message_id" };
  }

  const reportByChannel = reports.getReportByChannelId(channelId);
  if (reportByChannel && reportByChannel.reportId !== assignment.denunciaReportId) {
    return { kind: "invalid", reason: "report_id_mismatch" };
  }
  const report = reports.getReportById(assignment.denunciaReportId);
  if (!report) return { kind: "invalid", reason: "report_not_found" };
  if (report.reportId !== assignment.denunciaReportId) {
    return { kind: "invalid", reason: "report_id_mismatch" };
  }
  if (report.ticketChannelId !== assignment.channelId) {
    return { kind: "invalid", reason: "channel_mismatch" };
  }
  if (report.guildId !== assignment.guildId) {
    return { kind: "invalid", reason: "guild_mismatch" };
  }

  if (hasCompleteImmutableData(report)) {
    return {
      kind: "ready",
      source: "structured",
      snapshot: completeSnapshot(assignment, report),
    };
  }

  const nullCount = [report.involved, report.approximateDate, report.description]
    .filter((value) => value === null).length;
  if (nullCount !== 3) {
    return { kind: "fallback_v1", reason: "partial_snapshot" };
  }
  if (!dependencies.fetchMessage) {
    return { kind: "fallback_v1", reason: "message_fetch_unavailable" };
  }

  const message = await dependencies.fetchMessage(
    assignment.guildId,
    assignment.channelId,
    assignment.mainMessageId,
  );
  if (!message) return { kind: "fallback_v1", reason: "message_not_found" };

  const extracted = extractLegacyDenunciaImmutableData(message.embeds);
  if (extracted.kind === "not_importable") {
    return {
      kind: "fallback_v1",
      reason: "legacy_not_importable",
      legacyReason: extracted.reason,
    };
  }

  const imported = reports.importLegacySnapshot(
    backfillInput(assignment, extracted.data),
  );
  if (!backfillSucceeded(imported)) {
    return { kind: "fallback_v1", reason: "backfill_conflict" };
  }

  const persisted = reports.getReportById(assignment.denunciaReportId);
  if (!persisted) return { kind: "invalid", reason: "report_not_found" };
  if (!hasCompleteImmutableData(persisted)) {
    return { kind: "fallback_v1", reason: "backfill_conflict" };
  }

  return {
    kind: "ready",
    source: "legacy_import",
    snapshot: completeSnapshot(assignment, persisted),
  };
}
