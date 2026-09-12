import type { DenunciaEvidenceState } from "../data/denunciaEvidenceStore.js";

export const DENUNCIA_EVIDENCE_SYNC_TIMEOUT_MS = 5_000;

const REPORT_ID_PATTERN = /^[A-Za-z0-9-]{1,128}$/;

export interface DenunciaEvidenceStatePayload {
  evidenceState: DenunciaEvidenceState;
  evidenceCount: number;
  finalizedAt: string | null;
  updatedAt: string;
}

export interface DenunciaEvidenceStateInput extends DenunciaEvidenceStatePayload {
  reportId: string;
}

export type DenunciaEvidenceSyncResult =
  | { kind: "synced"; status: 200 }
  | { kind: "retryable"; code: "not_found" | "server_error" | "network_error" | "timeout"; status?: number }
  | { kind: "permanent"; code: "configuration_error" | "invalid_report_id" | "unauthorized" | "invalid_payload" | "invalid_evidence_transition" | "conflict" | "client_error"; status?: number };

export interface DenunciaEvidenceSyncDependencies {
  fetch?: typeof fetch;
  timeoutMs?: number;
  url?: string;
  secret?: string;
}

function conflictCode(body: string): string | undefined {
  if (!body.trim()) return undefined;
  try {
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== "object") return undefined;
    const record = parsed as Record<string, unknown>;
    const value = record.code ?? record.status ?? record.error;
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

function endpoint(baseUrl: string, reportId: string): string | undefined {
  try {
    const normalizedBase = baseUrl.replace(/\/+$/u, "");
    const target = new URL(
      `${normalizedBase}/internal/denuncias/${encodeURIComponent(reportId)}/evidence/state`,
    );
    if (target.protocol !== "http:" && target.protocol !== "https:") return undefined;
    return target.toString();
  } catch {
    return undefined;
  }
}

export function buildDenunciaEvidenceStatePayload(
  input: DenunciaEvidenceStateInput,
): DenunciaEvidenceStatePayload {
  return {
    evidenceState: input.evidenceState,
    evidenceCount: input.evidenceCount,
    finalizedAt: input.finalizedAt,
    updatedAt: input.updatedAt,
  };
}

export async function sendDenunciaEvidenceState(
  input: DenunciaEvidenceStateInput,
  dependencies: DenunciaEvidenceSyncDependencies = {},
): Promise<DenunciaEvidenceSyncResult> {
  if (!REPORT_ID_PATTERN.test(input.reportId)) {
    return { kind: "permanent", code: "invalid_report_id" };
  }

  const bridgeUrl = dependencies.url ?? process.env.DENUNCIAS_BRIDGE_URL;
  const bridgeSecret = dependencies.secret ?? process.env.DENUNCIAS_BRIDGE_SECRET;
  if (!bridgeUrl || !bridgeSecret) {
    return { kind: "permanent", code: "configuration_error" };
  }
  const requestUrl = endpoint(bridgeUrl, input.reportId);
  if (!requestUrl) {
    return { kind: "permanent", code: "configuration_error" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    dependencies.timeoutMs ?? DENUNCIA_EVIDENCE_SYNC_TIMEOUT_MS,
  );

  let response: Response;
  try {
    response = await (dependencies.fetch ?? fetch)(requestUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Bridge-Secret": bridgeSecret,
      },
      body: JSON.stringify(buildDenunciaEvidenceStatePayload(input)),
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
      return { kind: "retryable", code: "timeout" };
    }
    return { kind: "retryable", code: "network_error" };
  } finally {
    clearTimeout(timeout);
  }

  if (response.status === 200) return { kind: "synced", status: 200 };
  if (response.status === 404) {
    return { kind: "retryable", code: "not_found", status: 404 };
  }
  if (response.status >= 500) {
    return { kind: "retryable", code: "server_error", status: response.status };
  }
  if (response.status === 401) {
    return { kind: "permanent", code: "unauthorized", status: 401 };
  }
  if (response.status === 400) {
    return { kind: "permanent", code: "invalid_payload", status: 400 };
  }
  if (response.status === 409) {
    const code = conflictCode(await response.text().catch(() => ""));
    return {
      kind: "permanent",
      code: code === "invalid_evidence_transition" ? "invalid_evidence_transition" : "conflict",
      status: 409,
    };
  }
  return { kind: "permanent", code: "client_error", status: response.status };
}
