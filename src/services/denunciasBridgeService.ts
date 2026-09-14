export const DENUNCIAS_BRIDGE_TIMEOUT_MS = 5_000;

export interface DenunciaBridgePayload {
  reportId: string;
  guildId: string;
  ticketChannelId: string;
  authorId: string;
  authorDisplayName: string;
  involved: string;
  approximateDate: string;
  description: string;
  evidence?: string;
  createdAt: string;
}

export interface DenunciaBridgeInput {
  reportId: string;
  guildId: string;
  ticketChannelId: string;
  authorId: string;
  authorDisplayName: string;
  involved: string;
  approximateDate: string;
  description: string;
  evidence?: string;
}

export type DenunciaBridgeResult =
  | { kind: "published"; status: 201 }
  | { kind: "already_processed"; status: 200 }
  | { kind: "processing"; status: 202 }
  | { kind: "published_without_thread"; status: 500 }
  | { kind: "http_error"; status: number }
  | { kind: "invalid_response"; status: number }
  | { kind: "unavailable" }
  | { kind: "timeout" }
  | { kind: "unexpected_failure" };

export type DenunciaTicketBridgeResult =
  | DenunciaBridgeResult
  | { kind: "skipped" };

interface BridgeLogger {
  log(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, metadata?: Record<string, unknown>): void;
}

export interface DenunciasBridgeDependencies {
  fetch?: typeof fetch;
  logger?: BridgeLogger;
  now?: () => Date;
  timeoutMs?: number;
  url?: string;
  secret?: string;
}

export interface CreatedTicketBridgeInput extends DenunciaBridgeInput {
  ticketType: string;
}

export interface DenunciaAccusedIdentityPayload {
  reportId: string;
  sourceGuildId: string;
  accusedUserId: string;
  accusedDisplayName: string;
  addedByStaffId: string;
  addedAt: string;
}

export type DenunciaAccusedIdentityInput = DenunciaAccusedIdentityPayload;

export type DenunciaAccusedIdentityResult =
  | { kind: "synced"; status: 201 }
  | { kind: "already_synced"; status: 200 }
  | { kind: "http_error"; status: number }
  | { kind: "unavailable" }
  | { kind: "timeout" }
  | { kind: "unexpected_failure" };

const defaultLogger: BridgeLogger = console;

function logMetadata(
  input: Pick<DenunciaBridgeInput, "reportId" | "ticketChannelId">,
  status?: number,
): Record<string, unknown> {
  return {
    reportId: input.reportId,
    ticketChannelId: input.ticketChannelId,
    ...(status === undefined ? {} : { status }),
  };
}

function responseCode(body: string): string | undefined {
  const trimmedBody = body.trim();
  if (!trimmedBody) {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(trimmedBody);
    if (typeof parsed === "string") {
      return parsed;
    }

    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      const value = record.status ?? record.result;
      return typeof value === "string" ? value : undefined;
    }
  } catch {
    return trimmedBody;
  }

  return undefined;
}

function accusedEndpoint(baseUrl: string, reportId: string): string | undefined {
  try {
    const normalizedBase = baseUrl.replace(/\/+$/u, "");
    const target = new URL(
      `${normalizedBase}/internal/denuncias/${encodeURIComponent(reportId)}/accused`,
    );
    if (target.protocol !== "http:" && target.protocol !== "https:") {
      return undefined;
    }
    return target.toString();
  } catch {
    return undefined;
  }
}

export function buildDenunciaAccusedIdentityPayload(
  input: DenunciaAccusedIdentityInput,
): DenunciaAccusedIdentityPayload {
  return {
    reportId: input.reportId,
    sourceGuildId: input.sourceGuildId,
    accusedUserId: input.accusedUserId,
    accusedDisplayName: input.accusedDisplayName,
    addedByStaffId: input.addedByStaffId,
    addedAt: input.addedAt,
  };
}

export async function syncDenunciaAccusedIdentity(
  input: DenunciaAccusedIdentityInput,
  dependencies: DenunciasBridgeDependencies = {},
): Promise<DenunciaAccusedIdentityResult> {
  const logger = dependencies.logger ?? defaultLogger;
  const bridgeUrl = dependencies.url ?? process.env.DENUNCIAS_BRIDGE_URL;
  const bridgeSecret = dependencies.secret ?? process.env.DENUNCIAS_BRIDGE_SECRET;
  const metadata = {
    reportId: input.reportId,
    accusedUserId: input.accusedUserId,
  };

  if (!bridgeUrl || !bridgeSecret) {
    logger.warn("[DENUNCIAS-BRIDGE] sincronização de denunciado indisponível", metadata);
    return { kind: "unavailable" };
  }

  const requestUrl = accusedEndpoint(bridgeUrl, input.reportId);
  if (!requestUrl) {
    logger.warn("[DENUNCIAS-BRIDGE] sincronização de denunciado indisponível", metadata);
    return { kind: "unavailable" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    dependencies.timeoutMs ?? DENUNCIAS_BRIDGE_TIMEOUT_MS,
  );

  try {
    logger.log("[DENUNCIAS-BRIDGE] sincronizando denunciado", metadata);
    const response = await (dependencies.fetch ?? fetch)(requestUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Bridge-Secret": bridgeSecret,
      },
      body: JSON.stringify(buildDenunciaAccusedIdentityPayload(input)),
      signal: controller.signal,
    });
    const responseMetadata = { ...metadata, status: response.status };

    if (response.status === 201) {
      logger.log("[DENUNCIAS-BRIDGE] denunciado sincronizado", responseMetadata);
      return { kind: "synced", status: 201 };
    }

    if (response.status === 200) {
      logger.log("[DENUNCIAS-BRIDGE] denunciado já sincronizado", responseMetadata);
      return { kind: "already_synced", status: 200 };
    }

    logger.error("[DENUNCIAS-BRIDGE] falha ao sincronizar denunciado", responseMetadata);
    return { kind: "http_error", status: response.status };
  } catch (error) {
    if (
      controller.signal.aborted ||
      (error instanceof DOMException && error.name === "AbortError")
    ) {
      logger.warn("[DENUNCIAS-BRIDGE] sincronização de denunciado expirou", metadata);
      return { kind: "timeout" };
    }

    if (error instanceof TypeError) {
      logger.warn("[DENUNCIAS-BRIDGE] sincronização de denunciado indisponível", metadata);
      return { kind: "unavailable" };
    }

    logger.error("[DENUNCIAS-BRIDGE] falha inesperada ao sincronizar denunciado", metadata);
    return { kind: "unexpected_failure" };
  } finally {
    clearTimeout(timeout);
  }
}

export function buildDenunciaBridgePayload(
  input: DenunciaBridgeInput,
  now: () => Date = () => new Date(),
): DenunciaBridgePayload {
  return {
    reportId: input.reportId,
    guildId: input.guildId,
    ticketChannelId: input.ticketChannelId,
    authorId: input.authorId,
    authorDisplayName: input.authorDisplayName,
    involved: input.involved,
    approximateDate: input.approximateDate,
    description: input.description,
    ...(input.evidence === undefined ? {} : { evidence: input.evidence }),
    createdAt: now().toISOString(),
  };
}

export async function sendDenunciaToBridge(
  input: DenunciaBridgeInput,
  dependencies: DenunciasBridgeDependencies = {},
): Promise<DenunciaBridgeResult> {
  const logger = dependencies.logger ?? defaultLogger;
  const bridgeUrl = dependencies.url ?? process.env.DENUNCIAS_BRIDGE_URL;
  const bridgeSecret = dependencies.secret ?? process.env.DENUNCIAS_BRIDGE_SECRET;
  const requestFetch = dependencies.fetch ?? fetch;
  const timeoutMs = dependencies.timeoutMs ?? DENUNCIAS_BRIDGE_TIMEOUT_MS;
  const metadata = logMetadata(input);

  if (!bridgeUrl || !bridgeSecret) {
    logger.warn("[DENUNCIAS-BRIDGE] bridge indisponível", metadata);
    return { kind: "unavailable" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const payload = buildDenunciaBridgePayload(input, dependencies.now);
    logger.log("[DENUNCIAS-BRIDGE] enviando denúncia", metadata);

    const response = await requestFetch(
      `${bridgeUrl.replace(/\/+$/, "")}/internal/denuncias`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Bridge-Secret": bridgeSecret,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      },
    );
    const code = responseCode(await response.text());
    const responseMetadata = logMetadata(input, response.status);

    if (response.status === 201 && code === "published") {
      logger.log("[DENUNCIAS-BRIDGE] denúncia espelhada", responseMetadata);
      return { kind: "published", status: 201 };
    }

    if (response.status === 200 && code === "already_processed") {
      logger.log("[DENUNCIAS-BRIDGE] denúncia já processada", responseMetadata);
      return { kind: "already_processed", status: 200 };
    }

    if (response.status === 202 && code === "processing") {
      logger.log("[DENUNCIAS-BRIDGE] processamento em andamento", responseMetadata);
      return { kind: "processing", status: 202 };
    }

    if (response.status === 500 && code === "published_without_thread") {
      logger.warn(
        "[DENUNCIAS-BRIDGE] mensagem publicada, thread falhou",
        responseMetadata,
      );
      return { kind: "published_without_thread", status: 500 };
    }

    if ([200, 201, 202].includes(response.status)) {
      logger.warn("[DENUNCIAS-BRIDGE] resposta inválida", responseMetadata);
      return { kind: "invalid_response", status: response.status };
    }

    logger.error("[DENUNCIAS-BRIDGE] falha inesperada", responseMetadata);
    return { kind: "http_error", status: response.status };
  } catch (error) {
    if (controller.signal.aborted) {
      logger.warn("[DENUNCIAS-BRIDGE] bridge indisponível", metadata);
      return { kind: "timeout" };
    }

    if (error instanceof TypeError) {
      logger.warn("[DENUNCIAS-BRIDGE] bridge indisponível", metadata);
      return { kind: "unavailable" };
    }

    logger.error("[DENUNCIAS-BRIDGE] falha inesperada", metadata);
    return { kind: "unexpected_failure" };
  } finally {
    clearTimeout(timeout);
  }
}

export async function bridgeCreatedTicket(
  input: CreatedTicketBridgeInput,
  dependencies: DenunciasBridgeDependencies = {},
): Promise<DenunciaTicketBridgeResult> {
  if (input.ticketType !== "denuncia") {
    return { kind: "skipped" };
  }

  return sendDenunciaToBridge(input, dependencies);
}
