import {
  denunciaEvidenceStore,
  DenunciaEvidenceStore,
  DenunciaEvidenceSyncOutboxEntry,
} from "../data/denunciaEvidenceStore.js";
import { setDenunciaEvidenceSyncTrigger } from "./denunciaEvidenceSyncTrigger.js";
import {
  DenunciaEvidenceSyncResult,
  sendDenunciaEvidenceState,
} from "./denunciaEvidenceSyncService.js";

export const DENUNCIA_EVIDENCE_SYNC_INTERVAL_MS = 30_000;
const MAX_BACKOFF_MS = 30 * 60_000;

interface EvidenceSyncLogger {
  log(message: string, metadata?: Record<string, unknown>): void;
  warn(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, metadata?: Record<string, unknown>): void;
}

type EvidenceSyncStore = Pick<
  DenunciaEvidenceStore,
  | "listEligibleEvidenceSyncEntries"
  | "markEvidenceSyncSucceeded"
  | "markEvidenceSyncRetry"
  | "markEvidenceSyncPermanentFailure"
>;

export interface DenunciaEvidenceSyncWorkerDependencies {
  store?: EvidenceSyncStore;
  send?: (entry: DenunciaEvidenceSyncOutboxEntry) => Promise<DenunciaEvidenceSyncResult>;
  logger?: EvidenceSyncLogger;
  now?: () => Date;
  intervalMs?: number;
  batchSize?: number;
}

export function evidenceSyncBackoffMs(attemptCount: number): number {
  return Math.min(DENUNCIA_EVIDENCE_SYNC_INTERVAL_MS * 2 ** Math.max(0, attemptCount - 1), MAX_BACKOFF_MS);
}

function metadata(entry: DenunciaEvidenceSyncOutboxEntry, attempt: number, result?: DenunciaEvidenceSyncResult) {
  return {
    reportId: entry.reportId,
    evidenceState: entry.evidenceState,
    evidenceCount: entry.evidenceCount,
    attempt,
    ...(result && "status" in result && result.status !== undefined ? { httpStatus: result.status } : {}),
    ...(result && "code" in result ? { errorCode: result.code } : {}),
  };
}

export function createDenunciaEvidenceSyncWorker(
  dependencies: DenunciaEvidenceSyncWorkerDependencies = {},
) {
  const store = dependencies.store ?? denunciaEvidenceStore;
  const logger = dependencies.logger ?? console;
  const now = dependencies.now ?? (() => new Date());
  const send = dependencies.send ?? ((entry) => sendDenunciaEvidenceState({
    reportId: entry.reportId,
    evidenceState: entry.evidenceState,
    evidenceCount: entry.evidenceCount,
    finalizedAt: entry.finalizedAt,
    updatedAt: entry.updatedAt,
  }));
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let stopping = false;

  async function processEntry(entry: DenunciaEvidenceSyncOutboxEntry): Promise<void> {
    const attempt = entry.attemptCount + 1;
    let result: DenunciaEvidenceSyncResult;
    try {
      result = await send(entry);
    } catch {
      result = { kind: "retryable", code: "network_error" };
    }

    if (result.kind === "synced") {
      const changed = store.markEvidenceSyncSucceeded(entry.reportId, entry.version);
      logger.log("[DENUNCIAS-EVIDENCE-SYNC] sincronizado", { ...metadata(entry, attempt, result), stale: !changed });
      return;
    }

    const modifiedAt = now().toISOString();
    if (result.kind === "permanent") {
      const changed = store.markEvidenceSyncPermanentFailure(
        entry.reportId, entry.version, attempt, result.code, modifiedAt,
      );
      logger.error("[DENUNCIAS-EVIDENCE-SYNC] falha permanente", { ...metadata(entry, attempt, result), stale: !changed });
      return;
    }

    const nextAttemptAt = new Date(now().getTime() + evidenceSyncBackoffMs(attempt)).toISOString();
    const changed = store.markEvidenceSyncRetry(
      entry.reportId, entry.version, attempt, nextAttemptAt, result.code, modifiedAt,
    );
    logger.warn("[DENUNCIAS-EVIDENCE-SYNC] nova tentativa agendada", { ...metadata(entry, attempt, result), stale: !changed });
  }

  async function runOnce(): Promise<boolean> {
    if (running || stopping) return false;
    running = true;
    try {
      const entries = store.listEligibleEvidenceSyncEntries(
        now().toISOString(), dependencies.batchSize ?? 25,
      );
      for (const entry of entries) {
        if (stopping) break;
        await processEntry(entry);
      }
      return true;
    } catch {
      logger.error("[DENUNCIAS-EVIDENCE-SYNC] worker falhou", { errorCode: "worker_failure" });
      return true;
    } finally {
      running = false;
    }
  }

  function trigger(): void {
    if (!stopping) void runOnce();
  }

  function start(): void {
    if (timer || stopping) return;
    setDenunciaEvidenceSyncTrigger(trigger);
    trigger();
    timer = setInterval(trigger, dependencies.intervalMs ?? DENUNCIA_EVIDENCE_SYNC_INTERVAL_MS);
    timer.unref();
  }

  function stop(): void {
    stopping = true;
    setDenunciaEvidenceSyncTrigger(undefined);
    if (timer) clearInterval(timer);
    timer = undefined;
  }

  return { start, stop, runOnce, isRunning: () => running };
}

export const denunciaEvidenceSyncWorker = createDenunciaEvidenceSyncWorker();
