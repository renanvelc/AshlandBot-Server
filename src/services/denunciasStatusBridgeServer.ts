import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, IncomingMessage, Server, ServerResponse } from "node:http";
import { APIEmbed, Client } from "discord.js";
import type { DenunciaEvidenceStore } from "../data/denunciaEvidenceStore.js";
import { denunciaEvidenceStore } from "../data/denunciaEvidenceStore.js";
import {
  DenunciaReportStatus,
  ServiceAssignment,
  serviceAssignmentStore,
} from "../data/serviceAssignmentStore.js";
import {
  DenunciaServiceRefreshError,
  denunciaServiceRefreshErrorMetadata,
  refreshDenunciaServiceMessageLocked,
  type DenunciaServiceMessageLike,
} from "./denunciaServiceMessageRefresh.js";
import { enqueueServiceAction } from "./serviceActionQueue.js";
import { DENUNCIA_STATUS_LABELS } from "../utils/denunciaStatusPresentation.js";

const STATUS_ENDPOINT = "/internal/denuncias/status";
const MAX_BODY_BYTES = 16 * 1024;
const PAYLOAD_KEYS = new Set([
  "reportId",
  "ticketChannelId",
  "status",
  "changedByUserId",
  "changedAt",
]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SNOWFLAKE_PATTERN = /^[1-9]\d{16,19}$/;
const ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](\d{2}):(\d{2}))$/;

export interface DenunciaStatusPayload {
  reportId: string;
  ticketChannelId: string;
  status: DenunciaReportStatus;
  changedByUserId: string;
  changedAt: string;
}

interface StatusLogger {
  log(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, metadata?: Record<string, unknown>): void;
}

interface StoredAssignments {
  getByChannelId(channelId: string): ServiceAssignment | undefined;
  updateDenunciaReportStatus(
    channelId: string,
    reportId: string,
    status: DenunciaReportStatus,
  ): boolean;
}

type StoredReports = Pick<
  DenunciaEvidenceStore,
  "getReportById" | "getReportByChannelId" | "importLegacySnapshot"
>;

type StatusMessage = DenunciaServiceMessageLike;

interface StatusChannel {
  id: string;
  guildId: string;
  fetchMessage(messageId: string): Promise<StatusMessage | undefined>;
}

export interface DenunciasStatusDependencies {
  assignmentStore?: StoredAssignments;
  reportStore?: StoredReports;
  fetchChannel?: (
    guildId: string,
    channelId: string,
  ) => Promise<StatusChannel | undefined>;
  logger?: StatusLogger;
  serialize?: <T>(channelId: string, task: () => Promise<T>) => Promise<T>;
}

export interface DenunciasStatusServerOptions extends DenunciasStatusDependencies {
  client?: Client;
  guildId: string;
  secret: string;
}

export type DenunciaStatusUpdateResult =
  | { kind: "updated" | "already_updated" }
  | { kind: "not_found"; resource: "assignment" | "channel" | "message" }
  | { kind: "not_denuncia" }
  | { kind: "context_mismatch" };

function isReportStatus(value: unknown): value is DenunciaReportStatus {
  return value === "OPEN" || value === "IN_ANALYSIS" || value === "COMPLETED";
}

const STATUS_ORDER: Record<DenunciaReportStatus, number> = {
  OPEN: 0,
  IN_ANALYSIS: 1,
  COMPLETED: 2,
};

export function classifyDenunciaStatusTransition(
  current: DenunciaReportStatus,
  received: DenunciaReportStatus,
): "same" | "advance" | "stale" {
  if (current === received) return "same";
  return STATUS_ORDER[received] > STATUS_ORDER[current] ? "advance" : "stale";
}

function isIsoTimestamp(value: string): boolean {
  const match = ISO_TIMESTAMP_PATTERN.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) {
    return false;
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const offsetHour = offsetHourText === undefined ? 0 : Number(offsetHourText);
  const offsetMinute = offsetMinuteText === undefined ? 0 : Number(offsetMinuteText);
  const calendarDate = new Date(Date.UTC(year, month - 1, day));

  return (
    calendarDate.getUTCFullYear() === year &&
    calendarDate.getUTCMonth() === month - 1 &&
    calendarDate.getUTCDate() === day &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    offsetHour <= 23 &&
    offsetMinute <= 59
  );
}

export function parseDenunciaStatusPayload(value: unknown): DenunciaStatusPayload | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== PAYLOAD_KEYS.size || keys.some((key) => !PAYLOAD_KEYS.has(key))) {
    return undefined;
  }

  if (
    typeof record.reportId !== "string" ||
    !UUID_PATTERN.test(record.reportId) ||
    typeof record.ticketChannelId !== "string" ||
    !SNOWFLAKE_PATTERN.test(record.ticketChannelId) ||
    !isReportStatus(record.status) ||
    typeof record.changedByUserId !== "string" ||
    !SNOWFLAKE_PATTERN.test(record.changedByUserId) ||
    typeof record.changedAt !== "string" ||
    !isIsoTimestamp(record.changedAt)
  ) {
    return undefined;
  }

  return {
    reportId: record.reportId,
    ticketChannelId: record.ticketChannelId,
    status: record.status,
    changedByUserId: record.changedByUserId,
    changedAt: record.changedAt,
  };
}

export function bridgeSecretsMatch(received: string | undefined, expected: string): boolean {
  if (!received || !expected) {
    return false;
  }

  const receivedDigest = createHash("sha256").update(received, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(receivedDigest, expectedDigest);
}

export function buildStatusUpdatedEmbeds(
  embeds: readonly { toJSON(): APIEmbed }[],
  status: DenunciaReportStatus,
): { embeds: APIEmbed[]; alreadyUpdated: boolean } | undefined {
  if (embeds.length === 0) {
    return undefined;
  }

  const serialized = embeds.map((embed) => embed.toJSON());
  const firstEmbed = serialized[0];
  const fields = firstEmbed.fields ?? [];
  const label = DENUNCIA_STATUS_LABELS[status];
  const statusIndex = fields.findIndex((field) => field.name === "Status");
  const alreadyUpdated = statusIndex >= 0 && fields[statusIndex].value === label;
  const updatedFields = fields.map((field, index) =>
    index === statusIndex ? { ...field, value: label } : field,
  );

  if (statusIndex < 0) {
    updatedFields.push({ name: "Status", value: label, inline: true });
  }

  serialized[0] = { ...firstEmbed, fields: updatedFields };
  return { embeds: serialized, alreadyUpdated };
}

function defaultFetchChannel(client: Client) {
  return async (guildId: string, channelId: string): Promise<StatusChannel | undefined> => {
    const guild = await client.guilds.fetch(guildId);
    const channel = await guild.channels.fetch(channelId).catch(() => undefined);
    if (!channel || !channel.isTextBased() || channel.isDMBased()) {
      return undefined;
    }

    return {
      id: channel.id,
      guildId: channel.guildId,
      async fetchMessage(messageId: string) {
        try {
          return await channel.messages.fetch(messageId) as StatusMessage;
        } catch {
          return undefined;
        }
      },
    };
  };
}

export async function updateDenunciaTicketStatus(
  payload: DenunciaStatusPayload,
  guildId: string,
  dependencies: DenunciasStatusDependencies,
): Promise<DenunciaStatusUpdateResult> {
  const assignments = dependencies.assignmentStore ?? serviceAssignmentStore;
  const reports = dependencies.reportStore ?? denunciaEvidenceStore;
  const fetchChannel = dependencies.fetchChannel;
  if (!fetchChannel) {
    throw new Error("A consulta de canais do Discord não foi configurada.");
  }
  const serialize = dependencies.serialize ?? enqueueServiceAction;

  return serialize(payload.ticketChannelId, async () => {
    const assignment = assignments.getByChannelId(payload.ticketChannelId);
    if (!assignment) {
      return { kind: "not_found", resource: "assignment" };
    }

    if (assignment.serviceKind !== "ticket" || assignment.ticketType !== "denuncia") {
      return { kind: "not_denuncia" };
    }

    if (
      assignment.guildId !== guildId ||
      assignment.channelId !== payload.ticketChannelId ||
      !assignment.denunciaReportId ||
      assignment.denunciaReportId !== payload.reportId
    ) {
      return { kind: "context_mismatch" };
    }

    if (!assignment.denunciaReportStatus) {
      return { kind: "context_mismatch" };
    }

    const transition = classifyDenunciaStatusTransition(
      assignment.denunciaReportStatus,
      payload.status,
    );
    if (assignment.isClosing) {
      if (transition === "advance") {
        throw new Error(
          "Fechamento em andamento; o avanço de status deve ser tentado novamente.",
        );
      }
      return { kind: "already_updated" };
    }

    const channel = await fetchChannel(guildId, payload.ticketChannelId);
    if (!channel) {
      return { kind: "not_found", resource: "channel" };
    }
    if (channel.id !== payload.ticketChannelId || channel.guildId !== guildId) {
      return { kind: "context_mismatch" };
    }

    const previousStatus = assignment.denunciaReportStatus;
    const advanced = transition === "advance";
    if (advanced) {
      const stored = assignments.updateDenunciaReportStatus(
        payload.ticketChannelId,
        payload.reportId,
        payload.status,
      );
      if (!stored) {
        throw new Error("A denúncia deixou de corresponder ao contexto validado.");
      }
    }

    let rolledBack = false;
    const rollback = (): void => {
      if (
        advanced &&
        !rolledBack &&
        !assignments.updateDenunciaReportStatus(
          payload.ticketChannelId,
          payload.reportId,
          previousStatus,
        )
      ) {
        throw new Error("Não foi possível restaurar o status após falha visual.");
      }
      rolledBack = advanced || rolledBack;
    };

    try {
      const refresh = await refreshDenunciaServiceMessageLocked(
        payload.ticketChannelId,
        {
          assignmentStore: assignments,
          reportStore: reports,
          operation: "status",
          fetchMessage: async (_requestedGuildId, _channelId, messageId) =>
            channel.fetchMessage(messageId),
        },
      );

      if (refresh.kind === "not_found") {
        rollback();
        return { kind: "not_found", resource: refresh.resource };
      }
      if (refresh.kind === "skipped_closing") {
        rollback();
        return { kind: "already_updated" };
      }
      if (
        refresh.kind !== "updated_v2" &&
        refresh.kind !== "updated_v1_fallback"
      ) {
        throw new Error(`Não foi possível atualizar a apresentação: ${refresh.kind}.`);
      }

      return { kind: advanced ? "updated" : "already_updated" };
    } catch (error) {
      rollback();
      if (error instanceof DenunciaServiceRefreshError) {
        dependencies.logger?.error(
          "[DENUNCIA-REFRESH] falha",
          denunciaServiceRefreshErrorMetadata(error),
        );
      }
      throw error;
    }
  });
}

function sendJson(response: ServerResponse, statusCode: number, body: object): void {
  const json = JSON.stringify(body);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
  });
  response.end(json);
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new Error("payload_too_large");
    }
    chunks.push(buffer);
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function requestMetadata(payload: DenunciaStatusPayload, httpStatus: number) {
  return {
    reportId: payload.reportId,
    ticketChannelId: payload.ticketChannelId,
    status: payload.status,
    httpStatus,
  };
}

export function createDenunciasStatusServer(options: DenunciasStatusServerOptions): Server {
  const logger = options.logger ?? console;
  const dependencies: DenunciasStatusDependencies = {
    assignmentStore: options.assignmentStore,
    reportStore: options.reportStore,
    fetchChannel: options.fetchChannel ?? (options.client ? defaultFetchChannel(options.client) : undefined),
    logger,
    serialize: options.serialize,
  };

  return createServer(async (request, response) => {
    if (request.method !== "POST" || request.url?.split("?", 1)[0] !== STATUS_ENDPOINT) {
      sendJson(response, 404, { status: "not_found" });
      return;
    }

    const receivedSecret = request.headers["x-bridge-secret"];
    const secret = Array.isArray(receivedSecret) ? undefined : receivedSecret;
    if (!bridgeSecretsMatch(secret, options.secret)) {
      logger.warn("[DENUNCIAS-STATUS] falha de autenticação", { httpStatus: 401 });
      sendJson(response, 401, { status: "unauthorized" });
      return;
    }

    let payload: DenunciaStatusPayload | undefined;
    try {
      payload = parseDenunciaStatusPayload(await readJsonBody(request));
    } catch {
      payload = undefined;
    }

    if (!payload) {
      logger.warn("[DENUNCIAS-STATUS] payload inválido", { httpStatus: 400 });
      sendJson(response, 400, { status: "invalid_payload" });
      return;
    }

    logger.log("[DENUNCIAS-STATUS] atualização recebida", requestMetadata(payload, 200));

    try {
      const result = await updateDenunciaTicketStatus(payload, options.guildId, dependencies);
      const body = {
        reportId: payload.reportId,
        ticketChannelId: payload.ticketChannelId,
        reportStatus: payload.status,
      };

      if (result.kind === "updated" || result.kind === "already_updated") {
        const responseStatus = result.kind === "updated" ? "updated" : "already_updated";
        logger.log(
          result.kind === "updated"
            ? "[DENUNCIAS-STATUS] status atualizado"
            : "[DENUNCIAS-STATUS] já estava nesse status",
          requestMetadata(payload, 200),
        );
        sendJson(response, 200, { status: responseStatus, ...body });
        return;
      }

      if (result.kind === "not_found") {
        logger.warn("[DENUNCIAS-STATUS] ticket não encontrado", requestMetadata(payload, 404));
        sendJson(response, 404, { status: "not_found" });
        return;
      }

      if (result.kind === "not_denuncia") {
        logger.warn("[DENUNCIAS-STATUS] ticket não é denúncia", requestMetadata(payload, 409));
        sendJson(response, 409, { status: "not_denuncia" });
        return;
      }

      logger.warn("[DENUNCIAS-STATUS] ticket não corresponde à denúncia", requestMetadata(payload, 409));
      sendJson(response, 409, { status: "context_mismatch" });
    } catch {
      logger.error("[DENUNCIAS-STATUS] falha ao atualizar", requestMetadata(payload, 500));
      sendJson(response, 500, { status: "internal_error" });
    }
  });
}

export interface StartDenunciasStatusServerOptions {
  host?: string;
  port?: string;
  guildId: string;
  secret?: string;
  logger?: StatusLogger;
}

export async function startDenunciasStatusServer(
  client: Client,
  options: StartDenunciasStatusServerOptions,
): Promise<Server | undefined> {
  const logger = options.logger ?? console;
  const host = options.host ?? "127.0.0.1";
  const port = Number(options.port ?? "3743");

  if (host !== "127.0.0.1") {
    logger.error("[DENUNCIAS-STATUS] listener não iniciado: host deve ser 127.0.0.1");
    return undefined;
  }
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    logger.error("[DENUNCIAS-STATUS] listener não iniciado: porta inválida");
    return undefined;
  }
  if (!options.secret) {
    logger.error("[DENUNCIAS-STATUS] listener não iniciado: segredo não configurado");
    return undefined;
  }

  const server = createDenunciasStatusServer({
    client,
    guildId: options.guildId,
    secret: options.secret,
    logger,
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => reject(error);
      server.once("error", onError);
      server.listen(port, host, () => {
        server.off("error", onError);
        resolve();
      });
    });
  } catch {
    logger.error("[DENUNCIAS-STATUS] falha ao iniciar listener", { host, port });
    return undefined;
  }

  server.on("error", () => {
    logger.error("[DENUNCIAS-STATUS] erro no listener", { host, port });
  });
  logger.log("[DENUNCIAS-STATUS] listener iniciado", { host, port });
  return server;
}
