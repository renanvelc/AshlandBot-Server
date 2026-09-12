import { once } from "node:events";
import { createServer, IncomingMessage, Server, ServerResponse } from "node:http";
import type {
  DenunciaEvidence,
  DenunciaEvidenceStore,
} from "../data/denunciaEvidenceStore.js";
import { denunciaEvidenceStore } from "../data/denunciaEvidenceStore.js";
import { bridgeSecretsMatch } from "./denunciasStatusBridgeServer.js";

export const DENUNCIA_EVIDENCE_SOURCE_DEFAULT_HOST = "127.0.0.1";
export const DENUNCIA_EVIDENCE_SOURCE_DEFAULT_PORT = 3744;
export const DENUNCIA_EVIDENCE_DEFAULT_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const DENUNCIA_EVIDENCE_MAX_REDIRECTS = 3;

const UPSTREAM_TIMEOUT_MS = 30_000;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVIDENCE_ID_PATTERN = /^[1-9]\d{0,15}$/;
const LIST_PATTERN = /^\/internal\/denuncias\/([^/]+)\/evidence$/;
const FILE_PATTERN = /^\/internal\/denuncias\/([^/]+)\/evidence\/([^/]+)\/file$/;
const DISCORD_ATTACHMENT_HOSTS = new Set([
  "cdn.discordapp.com",
  "media.discordapp.net",
  "cdn.discordapp.net",
  "media.discordapp.com",
]);
const ALLOWED_IMAGE_CONTENT_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);
const IMAGE_EXTENSION_CONTENT_TYPES = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
]);

interface EvidenceSourceLogger {
  log(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, metadata?: Record<string, unknown>): void;
}

type EvidenceSourceStore = Pick<
  DenunciaEvidenceStore,
  "getReportById" | "listEvidence" | "getEvidenceById"
>;

export interface DenunciaEvidenceSourceServerOptions {
  secret: string;
  store?: EvidenceSourceStore;
  fetch?: typeof fetch;
  logger?: EvidenceSourceLogger;
  maxFileBytes?: number;
  validateSourceUrl?: (url: string) => boolean;
  upstreamTimeoutMs?: number;
}

export interface StartDenunciaEvidenceSourceServerOptions
  extends DenunciaEvidenceSourceServerOptions {
  host?: string;
  port?: string | number;
}

class EvidenceSourceError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly code: string,
  ) {
    super(code);
  }
}

function sendJson(response: ServerResponse, statusCode: number, body: object): void {
  if (response.headersSent || response.destroyed) return;
  const json = JSON.stringify(body);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
  });
  response.end(json);
}

function errorBody(code: string): { error: string } {
  return { error: code };
}

function decodeSegment(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function normalizedContentType(value: string | null): string | undefined {
  return value?.split(";", 1)[0].trim().toLowerCase() || undefined;
}

function filenameContentType(filename: string | null): string | undefined {
  const clean = filename?.split(/[\\/]/u).pop()?.toLowerCase();
  const extension = clean?.includes(".") ? clean.split(".").pop() : undefined;
  return extension ? IMAGE_EXTENSION_CONTENT_TYPES.get(extension) : undefined;
}

export function allowedEvidenceContentType(evidence: Pick<DenunciaEvidence, "contentType" | "filename">): string | undefined {
  const storedType = normalizedContentType(evidence.contentType);
  if (storedType) return ALLOWED_IMAGE_CONTENT_TYPES.has(storedType) ? storedType : undefined;
  return filenameContentType(evidence.filename);
}

export function isAllowedDiscordAttachmentUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password &&
      !url.port &&
      DISCORD_ATTACHMENT_HOSTS.has(url.hostname.toLowerCase()) &&
      url.pathname.startsWith("/attachments/")
    );
  } catch {
    return false;
  }
}

export function safeContentDisposition(filename: string | null, evidenceId: number): string {
  const basename = filename?.split(/[\\/]/u).pop() ?? "";
  const sanitized = basename
    .replace(/[\u0000-\u001f\u007f"\\]/gu, "_")
    .replace(/[^A-Za-z0-9._ -]/gu, "_")
    .replace(/^[. ]+|[. ]+$/gu, "")
    .slice(0, 120);
  const safeFilename = sanitized || `evidence-${evidenceId}`;
  return `attachment; filename="${safeFilename}"`;
}

function parseContentLength(value: string | null): number | undefined {
  if (!value || !/^\d+$/u.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function listingItem(reportId: string, evidence: DenunciaEvidence) {
  if (evidence.evidenceType === "LINK") {
    return {
      evidenceId: String(evidence.evidenceId),
      type: "LINK" as const,
      url: evidence.evidenceUrl,
    };
  }
  return {
    evidenceId: String(evidence.evidenceId),
    type: "ATTACHMENT" as const,
    filename: evidence.filename,
    contentType: evidence.contentType,
    sizeBytes: evidence.sizeBytes,
    downloadPath:
      `/internal/denuncias/${encodeURIComponent(reportId)}` +
      `/evidence/${evidence.evidenceId}/file`,
  };
}

async function fetchWithSafeRedirects(
  sourceUrl: string,
  requestFetch: typeof fetch,
  signal: AbortSignal,
  validateSourceUrl: (url: string) => boolean,
): Promise<Response> {
  let currentUrl = sourceUrl;
  for (let redirectCount = 0; redirectCount <= DENUNCIA_EVIDENCE_MAX_REDIRECTS; redirectCount += 1) {
    if (!validateSourceUrl(currentUrl)) {
      throw new EvidenceSourceError(502, "evidence_source_not_allowed");
    }

    let upstream: Response;
    try {
      upstream = await requestFetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal,
      });
    } catch {
      throw new EvidenceSourceError(502, "upstream_unavailable");
    }

    if (upstream.status < 300 || upstream.status > 399) return upstream;
    await upstream.body?.cancel().catch(() => undefined);
    if (redirectCount === DENUNCIA_EVIDENCE_MAX_REDIRECTS) {
      throw new EvidenceSourceError(502, "upstream_redirect_limit");
    }
    const location = upstream.headers.get("location");
    if (!location) throw new EvidenceSourceError(502, "upstream_invalid_redirect");
    try {
      currentUrl = new URL(location, currentUrl).toString();
    } catch {
      throw new EvidenceSourceError(502, "upstream_invalid_redirect");
    }
  }
  throw new EvidenceSourceError(502, "upstream_redirect_limit");
}

export async function streamWebBodyWithLimit(
  body: ReadableStream<Uint8Array>,
  response: Pick<ServerResponse, "write" | "destroy" | "destroyed">,
  maxFileBytes: number,
): Promise<number> {
  const reader = body.getReader();
  let streamedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      streamedBytes += value.byteLength;
      if (streamedBytes > maxFileBytes) {
        await reader.cancel().catch(() => undefined);
        throw new EvidenceSourceError(413, "evidence_too_large");
      }
      if (response.destroyed) throw new EvidenceSourceError(502, "client_disconnected");
      if (!response.write(Buffer.from(value))) {
        await once(response as ServerResponse, "drain");
      }
    }
    return streamedBytes;
  } finally {
    reader.releaseLock();
  }
}

function requestLogMetadata(
  startedAt: number,
  httpStatus: number,
  code: string,
  reportId?: string,
  evidenceId?: number,
  sizeBytes?: number,
) {
  return {
    ...(reportId ? { reportId } : {}),
    ...(evidenceId ? { evidenceId } : {}),
    httpStatus,
    code,
    ...(sizeBytes === undefined ? {} : { sizeBytes }),
    durationMs: Date.now() - startedAt,
  };
}

export function createDenunciaEvidenceSourceServer(
  options: DenunciaEvidenceSourceServerOptions,
): Server {
  const store = options.store ?? denunciaEvidenceStore;
  const logger = options.logger ?? console;
  const requestFetch = options.fetch ?? fetch;
  const maxFileBytes = options.maxFileBytes ?? DENUNCIA_EVIDENCE_DEFAULT_MAX_FILE_BYTES;
  const validateSourceUrl = options.validateSourceUrl ?? isAllowedDiscordAttachmentUrl;

  return createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const startedAt = Date.now();
    let reportId: string | undefined;
    let evidenceId: number | undefined;
    try {
      const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      const listMatch = request.method === "GET" ? LIST_PATTERN.exec(pathname) : null;
      const fileMatch = request.method === "GET" ? FILE_PATTERN.exec(pathname) : null;
      if (!listMatch && !fileMatch) {
        sendJson(response, 404, errorBody("not_found"));
        return;
      }

      const receivedSecret = request.headers["x-bridge-secret"];
      const secret = Array.isArray(receivedSecret) ? undefined : receivedSecret;
      if (!bridgeSecretsMatch(secret, options.secret)) {
        logger.warn("[DENUNCIAS-EVIDENCE-SOURCE] não autorizado", requestLogMetadata(startedAt, 401, "unauthorized"));
        sendJson(response, 401, errorBody("unauthorized"));
        return;
      }

      reportId = decodeSegment((listMatch ?? fileMatch)![1]);
      if (!reportId || !UUID_PATTERN.test(reportId)) {
        throw new EvidenceSourceError(400, "invalid_report_id");
      }
      if (fileMatch) {
        const evidenceIdText = decodeSegment(fileMatch[2]);
        if (!evidenceIdText || !EVIDENCE_ID_PATTERN.test(evidenceIdText)) {
          throw new EvidenceSourceError(400, "invalid_evidence_id");
        }
        evidenceId = Number(evidenceIdText);
        if (!Number.isSafeInteger(evidenceId)) {
          throw new EvidenceSourceError(400, "invalid_evidence_id");
        }
      }

      const report = store.getReportById(reportId);
      if (!report) throw new EvidenceSourceError(404, "report_not_found");
      if (report.evidenceState !== "FINALIZED") {
        throw new EvidenceSourceError(409, "evidence_not_finalized");
      }

      if (listMatch) {
        const evidence = store.listEvidence(reportId);
        if (evidence.length < 1) throw new EvidenceSourceError(404, "evidence_not_found");
        const body = {
          reportId,
          evidenceState: "FINALIZED",
          evidenceCount: evidence.length,
          finalizedAt: report.evidenceFinalizedAt,
          items: evidence.map((item) => listingItem(reportId!, item)),
        };
        sendJson(response, 200, body);
        logger.log("[DENUNCIAS-EVIDENCE-SOURCE] listagem enviada", requestLogMetadata(startedAt, 200, "listed", reportId, undefined, evidence.length));
        return;
      }

      const evidence = store.getEvidenceById(reportId, evidenceId!);
      if (!evidence) throw new EvidenceSourceError(404, "evidence_not_found");
      if (evidence.evidenceType !== "ATTACHMENT" || !evidence.evidenceUrl) {
        throw new EvidenceSourceError(409, "evidence_type_not_downloadable");
      }
      if (evidence.sizeBytes !== null && evidence.sizeBytes > maxFileBytes) {
        throw new EvidenceSourceError(413, "evidence_too_large");
      }
      const storedContentType = allowedEvidenceContentType(evidence);
      if (!storedContentType) {
        throw new EvidenceSourceError(409, "evidence_content_type_not_allowed");
      }

      const controller = new AbortController();
      const abortOnDisconnect = () => controller.abort();
      request.once("aborted", abortOnDisconnect);
      const timeout = setTimeout(
        () => controller.abort(),
        options.upstreamTimeoutMs ?? UPSTREAM_TIMEOUT_MS,
      );
      try {
        const upstream = await fetchWithSafeRedirects(
          evidence.evidenceUrl,
          requestFetch,
          controller.signal,
          validateSourceUrl,
        );
        if (!upstream.ok || !upstream.body) {
          throw new EvidenceSourceError(502, "upstream_unavailable");
        }
        const upstreamLength = parseContentLength(upstream.headers.get("content-length"));
        if (upstreamLength !== undefined && upstreamLength > maxFileBytes) {
          await upstream.body.cancel().catch(() => undefined);
          throw new EvidenceSourceError(413, "evidence_too_large");
        }
        const upstreamType = normalizedContentType(upstream.headers.get("content-type"));
        if (upstreamType && !ALLOWED_IMAGE_CONTENT_TYPES.has(upstreamType)) {
          await upstream.body.cancel().catch(() => undefined);
          throw new EvidenceSourceError(502, "upstream_content_type_not_allowed");
        }

        response.statusCode = 200;
        response.setHeader("Content-Type", upstreamType ?? storedContentType);
        response.setHeader("Content-Disposition", safeContentDisposition(evidence.filename, evidence.evidenceId));
        if (upstreamLength !== undefined) response.setHeader("Content-Length", upstreamLength);
        const streamedBytes = await streamWebBodyWithLimit(upstream.body, response, maxFileBytes);
        response.end();
        logger.log("[DENUNCIAS-EVIDENCE-SOURCE] arquivo transmitido", requestLogMetadata(startedAt, 200, "streamed", reportId, evidenceId, streamedBytes));
      } finally {
        clearTimeout(timeout);
        request.off("aborted", abortOnDisconnect);
        controller.abort();
      }
    } catch (error) {
      const sourceError = error instanceof EvidenceSourceError
        ? error
        : new EvidenceSourceError(500, "internal_error");
      const metadata = requestLogMetadata(
        startedAt,
        sourceError.httpStatus,
        sourceError.code,
        reportId,
        evidenceId,
      );
      if (sourceError.httpStatus >= 500) logger.error("[DENUNCIAS-EVIDENCE-SOURCE] falha", metadata);
      else logger.warn("[DENUNCIAS-EVIDENCE-SOURCE] requisição rejeitada", metadata);
      if (response.headersSent) response.destroy();
      else sendJson(response, sourceError.httpStatus, errorBody(sourceError.code));
    }
  });
}

let activeServer: Server | undefined;

export async function startDenunciaEvidenceSourceServer(
  options: StartDenunciaEvidenceSourceServerOptions,
): Promise<Server | undefined> {
  const logger = options.logger ?? console;
  const host = options.host ?? DENUNCIA_EVIDENCE_SOURCE_DEFAULT_HOST;
  const port = Number(options.port ?? DENUNCIA_EVIDENCE_SOURCE_DEFAULT_PORT);
  if (host !== DENUNCIA_EVIDENCE_SOURCE_DEFAULT_HOST) {
    logger.error("[DENUNCIAS-EVIDENCE-SOURCE] listener não iniciado", { errorCode: "invalid_host" });
    return undefined;
  }
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    logger.error("[DENUNCIAS-EVIDENCE-SOURCE] listener não iniciado", { errorCode: "invalid_port" });
    return undefined;
  }
  if (!options.secret) {
    logger.error("[DENUNCIAS-EVIDENCE-SOURCE] listener não iniciado", { errorCode: "missing_secret" });
    return undefined;
  }
  if (activeServer?.listening) return activeServer;

  const server = createDenunciaEvidenceSourceServer(options);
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
    logger.error("[DENUNCIAS-EVIDENCE-SOURCE] falha ao iniciar listener", {
      host,
      port,
      errorCode: "bind_failed",
    });
    return undefined;
  }

  activeServer = server;
  server.once("close", () => {
    if (activeServer === server) activeServer = undefined;
  });
  server.on("error", () => {
    logger.error("[DENUNCIAS-EVIDENCE-SOURCE] erro no listener", { host, port, errorCode: "listener_error" });
  });
  logger.log("[DENUNCIAS-EVIDENCE-SOURCE] listener iniciado", { host, port });
  return server;
}

export async function stopDenunciaEvidenceSourceServer(
  server: Server | undefined,
  graceMs = 1_000,
): Promise<void> {
  if (!server) return;
  await new Promise<void>((resolve) => {
    const forceClose = setTimeout(() => {
      server.closeAllConnections();
      resolve();
    }, graceMs);
    forceClose.unref();
    server.close(() => {
      clearTimeout(forceClose);
      resolve();
    });
    server.closeIdleConnections();
  });
}

export function evidenceMaxFileBytesFromEnv(value: string | undefined): number {
  if (!value) return DENUNCIA_EVIDENCE_DEFAULT_MAX_FILE_BYTES;
  const megabytes = Number(value);
  if (!Number.isFinite(megabytes) || megabytes <= 0 || megabytes > 100) {
    return DENUNCIA_EVIDENCE_DEFAULT_MAX_FILE_BYTES;
  }
  return Math.floor(megabytes * 1024 * 1024);
}
