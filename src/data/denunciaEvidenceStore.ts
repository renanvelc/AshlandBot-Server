import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { getSqliteDatabasePath } from "../config/runtimeEnvironment.js";
import { triggerDenunciaEvidenceSync } from "../services/denunciaEvidenceSyncTrigger.js";

export const DENUNCIA_EVIDENCE_SCHEMA_VERSION = 3;

export type DenunciaEvidenceState = "COLLECTING" | "FINALIZED";
export type DenunciaEvidenceType = "ATTACHMENT" | "LINK";

export interface DenunciaReport {
  reportId: string;
  ticketChannelId: string;
  guildId: string;
  authorId: string;
  involved: string | null;
  approximateDate: string | null;
  description: string | null;
  evidenceState: DenunciaEvidenceState;
  evidenceCollectionMessageId: string | null;
  evidenceFinalizedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterDenunciaReportInput {
  reportId: string;
  ticketChannelId: string;
  guildId: string;
  authorId: string;
  involved: string;
  approximateDate: string;
  description: string;
}

export interface ImportLegacyDenunciaSnapshotInput {
  reportId: string;
  ticketChannelId: string;
  guildId: string;
  involved: string;
  approximateDate: string;
  description: string;
}

export type ImportLegacyDenunciaSnapshotResult =
  | { kind: "imported"; report: DenunciaReport }
  | { kind: "already_present"; report: DenunciaReport }
  | {
      kind: "conflict";
      reason:
        | "context_mismatch"
        | "partial_snapshot"
        | "immutable_mismatch"
        | "invalid_data";
      report: DenunciaReport;
    }
  | { kind: "report_not_found" };

export interface DenunciaEvidence {
  evidenceId: number;
  reportId: string;
  ticketChannelId: string;
  sourceMessageId: string;
  sourceAttachmentId: string | null;
  evidenceType: DenunciaEvidenceType;
  evidenceUrl: string | null;
  filename: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  createdAt: string;
}

export interface NewDenunciaEvidence {
  sourceMessageId: string;
  sourceAttachmentId?: string | null;
  evidenceType: DenunciaEvidenceType;
  evidenceUrl?: string | null;
  filename?: string | null;
  contentType?: string | null;
  sizeBytes?: number | null;
}

export type DenunciaEvidenceSyncStatus = "PENDING" | "PERMANENT_FAILURE";

export interface DenunciaEvidenceSyncOutboxEntry {
  reportId: string;
  evidenceState: DenunciaEvidenceState;
  evidenceCount: number;
  finalizedAt: string | null;
  updatedAt: string;
  syncStatus: DenunciaEvidenceSyncStatus;
  attemptCount: number;
  nextAttemptAt: string | null;
  lastErrorCode: string | null;
  version: number;
  createdAt: string;
  modifiedAt: string;
}

interface DenunciaReportRow {
  report_id: string;
  ticket_channel_id: string;
  guild_id: string;
  author_id: string;
  involved: string | null;
  approximate_date: string | null;
  description: string | null;
  evidence_state: DenunciaEvidenceState;
  evidence_collection_message_id: string | null;
  evidence_finalized_at: string | null;
  created_at: string;
  updated_at: string;
}

interface DenunciaEvidenceRow {
  evidence_id: number;
  report_id: string;
  ticket_channel_id: string;
  source_message_id: string;
  source_attachment_id: string | null;
  evidence_type: DenunciaEvidenceType;
  evidence_url: string | null;
  filename: string | null;
  content_type: string | null;
  size_bytes: number | null;
  created_at: string;
}

interface DenunciaEvidenceSyncOutboxRow {
  report_id: string;
  evidence_state: DenunciaEvidenceState;
  evidence_count: number;
  finalized_at: string | null;
  updated_at: string;
  sync_status: DenunciaEvidenceSyncStatus;
  attempt_count: number;
  next_attempt_at: string | null;
  last_error_code: string | null;
  version: number;
  created_at: string;
  modified_at: string;
}

export type AddEvidenceResult =
  | { kind: "recorded"; inserted: number }
  | { kind: "ignored"; reason: "report_not_found" | "context_mismatch" | "not_collecting" };

export type FinalizeEvidenceResult =
  | { kind: "finalized"; evidenceCount: number; finalizedAt: string }
  | { kind: "no_evidence" }
  | { kind: "not_collecting"; evidenceCount: number }
  | { kind: "rejected"; reason: "report_not_found" | "context_mismatch" };

function toReport(row: DenunciaReportRow | undefined): DenunciaReport | undefined {
  if (!row) return undefined;
  return {
    reportId: row.report_id,
    ticketChannelId: row.ticket_channel_id,
    guildId: row.guild_id,
    authorId: row.author_id,
    involved: row.involved,
    approximateDate: row.approximate_date,
    description: row.description,
    evidenceState: row.evidence_state,
    evidenceCollectionMessageId: row.evidence_collection_message_id,
    evidenceFinalizedAt: row.evidence_finalized_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toEvidence(row: DenunciaEvidenceRow): DenunciaEvidence {
  return {
    evidenceId: row.evidence_id,
    reportId: row.report_id,
    ticketChannelId: row.ticket_channel_id,
    sourceMessageId: row.source_message_id,
    sourceAttachmentId: row.source_attachment_id,
    evidenceType: row.evidence_type,
    evidenceUrl: row.evidence_url,
    filename: row.filename,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at,
  };
}

function toOutboxEntry(row: DenunciaEvidenceSyncOutboxRow | undefined): DenunciaEvidenceSyncOutboxEntry | undefined {
  if (!row) return undefined;
  return {
    reportId: row.report_id,
    evidenceState: row.evidence_state,
    evidenceCount: row.evidence_count,
    finalizedAt: row.finalized_at,
    updatedAt: row.updated_at,
    syncStatus: row.sync_status,
    attemptCount: row.attempt_count,
    nextAttemptAt: row.next_attempt_at,
    lastErrorCode: row.last_error_code,
    version: row.version,
    createdAt: row.created_at,
    modifiedAt: row.modified_at,
  };
}

function nextIsoTimestamp(previous: string | null, now = new Date()): string {
  const previousTime = previous ? Date.parse(previous) : Number.NaN;
  const time = Number.isFinite(previousTime)
    ? Math.max(now.getTime(), previousTime + 1)
    : now.getTime();
  return new Date(time).toISOString();
}

export function createDenunciaEvidenceStore(databasePath: string) {
  mkdirSync(dirname(databasePath), { recursive: true });
  const database = new Database(databasePath);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.pragma("busy_timeout = 5000");

  const migrate = database.transaction(() => {
    database.exec(`
      CREATE TABLE IF NOT EXISTS denuncia_reports (
        report_id TEXT PRIMARY KEY,
        ticket_channel_id TEXT NOT NULL UNIQUE,
        guild_id TEXT NOT NULL,
        author_id TEXT NOT NULL,
        involved TEXT,
        approximate_date TEXT,
        description TEXT,
        evidence_state TEXT NOT NULL DEFAULT 'COLLECTING'
          CHECK(evidence_state IN ('COLLECTING', 'FINALIZED')),
        evidence_collection_message_id TEXT,
        evidence_finalized_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK(
          (evidence_state = 'COLLECTING' AND evidence_finalized_at IS NULL)
          OR (evidence_state = 'FINALIZED' AND evidence_finalized_at IS NOT NULL)
        )
      );

      CREATE INDEX IF NOT EXISTS idx_denuncia_reports_ticket_context
        ON denuncia_reports (guild_id, ticket_channel_id, evidence_state);

      CREATE TABLE IF NOT EXISTS denuncia_evidence (
        evidence_id INTEGER PRIMARY KEY AUTOINCREMENT,
        report_id TEXT NOT NULL,
        ticket_channel_id TEXT NOT NULL,
        source_message_id TEXT NOT NULL,
        source_attachment_id TEXT,
        evidence_type TEXT NOT NULL CHECK(evidence_type IN ('ATTACHMENT', 'LINK')),
        evidence_url TEXT,
        filename TEXT,
        content_type TEXT,
        size_bytes INTEGER CHECK(size_bytes IS NULL OR size_bytes >= 0),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(report_id) REFERENCES denuncia_reports(report_id),
        CHECK(
          (evidence_type = 'ATTACHMENT' AND source_attachment_id IS NOT NULL)
          OR (evidence_type = 'LINK' AND evidence_url IS NOT NULL)
        )
      );

      CREATE INDEX IF NOT EXISTS idx_denuncia_evidence_report
        ON denuncia_evidence (report_id, created_at);

      CREATE UNIQUE INDEX IF NOT EXISTS uq_denuncia_evidence_attachment
        ON denuncia_evidence (report_id, source_attachment_id)
        WHERE evidence_type = 'ATTACHMENT';

      CREATE UNIQUE INDEX IF NOT EXISTS uq_denuncia_evidence_link_message
        ON denuncia_evidence (report_id, source_message_id, evidence_url)
        WHERE evidence_type = 'LINK';

      CREATE TABLE IF NOT EXISTS denuncia_evidence_sync_outbox (
        report_id TEXT PRIMARY KEY,
        evidence_state TEXT NOT NULL CHECK(evidence_state IN ('COLLECTING', 'FINALIZED')),
        evidence_count INTEGER NOT NULL CHECK(evidence_count >= 0),
        finalized_at TEXT,
        updated_at TEXT NOT NULL,
        sync_status TEXT NOT NULL DEFAULT 'PENDING'
          CHECK(sync_status IN ('PENDING', 'PERMANENT_FAILURE')),
        attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count >= 0),
        next_attempt_at TEXT,
        last_error_code TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
        created_at TEXT NOT NULL,
        modified_at TEXT NOT NULL,
        FOREIGN KEY(report_id) REFERENCES denuncia_reports(report_id),
        CHECK(
          (evidence_state = 'COLLECTING' AND finalized_at IS NULL)
          OR (evidence_state = 'FINALIZED' AND finalized_at IS NOT NULL)
        )
      );

      CREATE INDEX IF NOT EXISTS idx_denuncia_evidence_sync_pending
        ON denuncia_evidence_sync_outbox (sync_status, next_attempt_at);
    `);

    const currentVersion = database.pragma("user_version", { simple: true }) as number;
    if (currentVersion < 2) {
      database.exec(`
        UPDATE denuncia_reports
        SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');

        INSERT OR IGNORE INTO denuncia_evidence_sync_outbox (
          report_id, evidence_state, evidence_count, finalized_at, updated_at,
          sync_status, attempt_count, next_attempt_at, last_error_code,
          version, created_at, modified_at
        )
        SELECT
          reports.report_id,
          reports.evidence_state,
          COUNT(evidence.evidence_id),
          reports.evidence_finalized_at,
          reports.updated_at,
          'PENDING', 0, NULL, NULL, 1, reports.updated_at, reports.updated_at
        FROM denuncia_reports AS reports
        LEFT JOIN denuncia_evidence AS evidence ON evidence.report_id = reports.report_id
        GROUP BY reports.report_id;
      `);
    }
    if (currentVersion < 3) {
      const reportColumns = new Set(
        (database.prepare("PRAGMA table_info(denuncia_reports)").all() as { name: string }[])
          .map((column) => column.name),
      );

      if (!reportColumns.has("involved")) {
        database.exec("ALTER TABLE denuncia_reports ADD COLUMN involved TEXT");
      }
      if (!reportColumns.has("approximate_date")) {
        database.exec("ALTER TABLE denuncia_reports ADD COLUMN approximate_date TEXT");
      }
      if (!reportColumns.has("description")) {
        database.exec("ALTER TABLE denuncia_reports ADD COLUMN description TEXT");
      }
    }
    if (currentVersion < DENUNCIA_EVIDENCE_SCHEMA_VERSION) {
      database.pragma(`user_version = ${DENUNCIA_EVIDENCE_SCHEMA_VERSION}`);
    }
  });
  migrate.immediate();

  const getReportByIdStatement = database.prepare(
    "SELECT * FROM denuncia_reports WHERE report_id = ?",
  );
  const getReportByChannelStatement = database.prepare(
    "SELECT * FROM denuncia_reports WHERE ticket_channel_id = ?",
  );
  const insertReportStatement = database.prepare(`
    INSERT OR IGNORE INTO denuncia_reports
      (report_id, ticket_channel_id, guild_id, author_id,
       involved, approximate_date, description, evidence_state,
       evidence_finalized_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'COLLECTING', NULL, ?, ?)
  `);
  const updateCollectionMessageStatement = database.prepare(`
    UPDATE denuncia_reports
    SET evidence_collection_message_id = ?, updated_at = ?
    WHERE report_id = ? AND ticket_channel_id = ?
  `);
  const importLegacySnapshotStatement = database.prepare(`
    UPDATE denuncia_reports
    SET involved = ?, approximate_date = ?, description = ?, updated_at = ?
    WHERE report_id = ?
      AND ticket_channel_id = ?
      AND guild_id = ?
      AND involved IS NULL
      AND approximate_date IS NULL
      AND description IS NULL
  `);
  const insertEvidenceStatement = database.prepare(`
    INSERT OR IGNORE INTO denuncia_evidence (
      report_id, ticket_channel_id, source_message_id, source_attachment_id,
      evidence_type, evidence_url, filename, content_type, size_bytes
    ) VALUES (
      @reportId, @ticketChannelId, @sourceMessageId, @sourceAttachmentId,
      @evidenceType, @evidenceUrl, @filename, @contentType, @sizeBytes
    )
  `);
  const countEvidenceStatement = database.prepare(
    "SELECT COUNT(*) AS count FROM denuncia_evidence WHERE report_id = ?",
  );
  const listEvidenceStatement = database.prepare(
    "SELECT * FROM denuncia_evidence WHERE report_id = ? ORDER BY created_at, evidence_id",
  );
  const getEvidenceByIdStatement = database.prepare(
    "SELECT * FROM denuncia_evidence WHERE report_id = ? AND evidence_id = ?",
  );
  const finalizeStatement = database.prepare(`
    UPDATE denuncia_reports
    SET evidence_state = 'FINALIZED', evidence_finalized_at = ?, updated_at = ?
    WHERE report_id = ? AND evidence_state = 'COLLECTING'
  `);
  const getOutboxStatement = database.prepare(
    "SELECT * FROM denuncia_evidence_sync_outbox WHERE report_id = ?",
  );
  const listEligibleOutboxStatement = database.prepare(`
    SELECT * FROM denuncia_evidence_sync_outbox
    WHERE sync_status = 'PENDING'
      AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
    ORDER BY COALESCE(next_attempt_at, created_at), report_id
    LIMIT ?
  `);
  const enqueueOutboxStatement = database.prepare(`
    INSERT INTO denuncia_evidence_sync_outbox (
      report_id, evidence_state, evidence_count, finalized_at, updated_at,
      sync_status, attempt_count, next_attempt_at, last_error_code,
      version, created_at, modified_at
    ) VALUES (?, ?, ?, ?, ?, 'PENDING', 0, NULL, NULL, 1, ?, ?)
    ON CONFLICT(report_id) DO UPDATE SET
      evidence_state = excluded.evidence_state,
      evidence_count = excluded.evidence_count,
      finalized_at = excluded.finalized_at,
      updated_at = excluded.updated_at,
      sync_status = 'PENDING',
      attempt_count = 0,
      next_attempt_at = NULL,
      last_error_code = NULL,
      version = denuncia_evidence_sync_outbox.version + 1,
      modified_at = excluded.modified_at
    WHERE denuncia_evidence_sync_outbox.evidence_state <> 'FINALIZED'
      OR excluded.evidence_state = 'FINALIZED'
  `);
  const updateReportTimestampStatement = database.prepare(
    "UPDATE denuncia_reports SET updated_at = ? WHERE report_id = ?",
  );
  const deleteOutboxCasStatement = database.prepare(`
    DELETE FROM denuncia_evidence_sync_outbox
    WHERE report_id = ? AND version = ? AND sync_status = 'PENDING'
  `);
  const retryOutboxCasStatement = database.prepare(`
    UPDATE denuncia_evidence_sync_outbox
    SET attempt_count = ?, next_attempt_at = ?, last_error_code = ?, modified_at = ?
    WHERE report_id = ? AND version = ? AND sync_status = 'PENDING'
  `);
  const failOutboxCasStatement = database.prepare(`
    UPDATE denuncia_evidence_sync_outbox
    SET sync_status = 'PERMANENT_FAILURE', attempt_count = ?, next_attempt_at = NULL,
        last_error_code = ?, modified_at = ?
    WHERE report_id = ? AND version = ? AND sync_status = 'PENDING'
  `);

  function enqueuePersistedState(report: DenunciaReport, evidenceCount: number, updatedAt: string): void {
    enqueueOutboxStatement.run(
      report.reportId,
      report.evidenceState,
      evidenceCount,
      report.evidenceFinalizedAt,
      updatedAt,
      updatedAt,
      updatedAt,
    );
  }

  function getReportById(reportId: string): DenunciaReport | undefined {
    return toReport(getReportByIdStatement.get(reportId) as DenunciaReportRow | undefined);
  }

  const registerReportTransaction = database.transaction((
    input: RegisterDenunciaReportInput,
  ): DenunciaReport => {
    const updatedAt = new Date().toISOString();
    const inserted = insertReportStatement.run(
      input.reportId,
      input.ticketChannelId,
      input.guildId,
      input.authorId,
      input.involved,
      input.approximateDate,
      input.description,
      updatedAt,
      updatedAt,
    ).changes;
    const report = getReportById(input.reportId);
    if (!report) throw new Error(`Não foi possível registrar a denúncia ${input.reportId}.`);
    if (
      report.ticketChannelId !== input.ticketChannelId ||
      report.guildId !== input.guildId ||
      report.authorId !== input.authorId ||
      report.involved !== input.involved ||
      report.approximateDate !== input.approximateDate ||
      report.description !== input.description
    ) {
      throw new Error(`A denúncia ${input.reportId} já possui um contexto incompatível.`);
    }
    if (inserted === 1) enqueuePersistedState(report, 0, report.updatedAt);
    return report;
  });

  function hasUsableLegacyValue(value: string): boolean {
    const normalized = value.trim();
    return normalized.length > 0 &&
      normalized !== "Não informado" &&
      normalized !== "[Não informado]";
  }

  function classifyExistingLegacySnapshot(
    report: DenunciaReport,
    input: ImportLegacyDenunciaSnapshotInput,
  ): ImportLegacyDenunciaSnapshotResult {
    const values = [report.involved, report.approximateDate, report.description];
    const nullCount = values.filter((value) => value === null).length;

    if (nullCount > 0 && nullCount < values.length) {
      return { kind: "conflict", reason: "partial_snapshot", report };
    }

    if (nullCount === 0) {
      return report.involved === input.involved &&
          report.approximateDate === input.approximateDate &&
          report.description === input.description
        ? { kind: "already_present", report }
        : { kind: "conflict", reason: "immutable_mismatch", report };
    }

    return { kind: "conflict", reason: "immutable_mismatch", report };
  }

  const importLegacySnapshotTransaction = database.transaction((
    input: ImportLegacyDenunciaSnapshotInput,
  ): ImportLegacyDenunciaSnapshotResult => {
    const report = getReportById(input.reportId);
    if (!report) return { kind: "report_not_found" };
    if (
      report.ticketChannelId !== input.ticketChannelId ||
      report.guildId !== input.guildId
    ) {
      return { kind: "conflict", reason: "context_mismatch", report };
    }

    const values = [report.involved, report.approximateDate, report.description];
    const nullCount = values.filter((value) => value === null).length;
    if (nullCount !== values.length) {
      return classifyExistingLegacySnapshot(report, input);
    }
    if (![
      input.involved,
      input.approximateDate,
      input.description,
    ].every(hasUsableLegacyValue)) {
      return { kind: "conflict", reason: "invalid_data", report };
    }

    const updatedAt = nextIsoTimestamp(report.updatedAt);
    const changed = importLegacySnapshotStatement.run(
      input.involved,
      input.approximateDate,
      input.description,
      updatedAt,
      input.reportId,
      input.ticketChannelId,
      input.guildId,
    ).changes;
    const persisted = getReportById(input.reportId);
    if (!persisted) return { kind: "report_not_found" };

    return changed === 1
      ? { kind: "imported", report: persisted }
      : classifyExistingLegacySnapshot(persisted, input);
  });

  const addEvidenceTransaction = database.transaction((context: {
    reportId: string;
    ticketChannelId: string;
    guildId: string;
    authorId: string;
  }, items: NewDenunciaEvidence[]): AddEvidenceResult => {
    const report = getReportById(context.reportId);
    if (!report) return { kind: "ignored", reason: "report_not_found" };
    if (
      report.ticketChannelId !== context.ticketChannelId ||
      report.guildId !== context.guildId ||
      report.authorId !== context.authorId
    ) return { kind: "ignored", reason: "context_mismatch" };
    if (report.evidenceState !== "COLLECTING") {
      return { kind: "ignored", reason: "not_collecting" };
    }

    let inserted = 0;
    for (const item of items) {
      inserted += insertEvidenceStatement.run({
        reportId: context.reportId,
        ticketChannelId: context.ticketChannelId,
        sourceMessageId: item.sourceMessageId,
        sourceAttachmentId: item.sourceAttachmentId ?? null,
        evidenceType: item.evidenceType,
        evidenceUrl: item.evidenceUrl ?? null,
        filename: item.filename ?? null,
        contentType: item.contentType ?? null,
        sizeBytes: item.sizeBytes ?? null,
      }).changes;
    }
    if (inserted > 0) {
      const evidenceCount = (countEvidenceStatement.get(context.reportId) as { count: number }).count;
      const updatedAt = nextIsoTimestamp(report.updatedAt);
      updateReportTimestampStatement.run(updatedAt, context.reportId);
      enqueuePersistedState({ ...report, updatedAt }, evidenceCount, updatedAt);
    }
    return { kind: "recorded", inserted };
  });

  const finalizeTransaction = database.transaction((context: {
    reportId: string;
    ticketChannelId: string;
    guildId: string;
    authorId: string;
  }): FinalizeEvidenceResult => {
    const report = getReportById(context.reportId);
    if (!report) return { kind: "rejected", reason: "report_not_found" };
    if (
      report.ticketChannelId !== context.ticketChannelId ||
      report.guildId !== context.guildId ||
      report.authorId !== context.authorId
    ) return { kind: "rejected", reason: "context_mismatch" };
    const evidenceCount = (countEvidenceStatement.get(context.reportId) as { count: number }).count;
    if (report.evidenceState !== "COLLECTING") {
      return { kind: "not_collecting", evidenceCount };
    }
    if (evidenceCount === 0) return { kind: "no_evidence" };

    const finalizedAt = nextIsoTimestamp(report.updatedAt);
    const result = finalizeStatement.run(finalizedAt, finalizedAt, context.reportId);
    if (result.changes !== 1) return { kind: "not_collecting", evidenceCount };
    enqueuePersistedState({
      ...report,
      evidenceState: "FINALIZED",
      evidenceFinalizedAt: finalizedAt,
      updatedAt: finalizedAt,
    }, evidenceCount, finalizedAt);
    return { kind: "finalized", evidenceCount, finalizedAt };
  });

  return {
    registerReport(input: RegisterDenunciaReportInput) {
      const result = registerReportTransaction.immediate(input);
      triggerDenunciaEvidenceSync();
      return result;
    },
    getReportById,
    getReportByChannelId(channelId: string) {
      return toReport(getReportByChannelStatement.get(channelId) as DenunciaReportRow | undefined);
    },
    importLegacySnapshot(input: ImportLegacyDenunciaSnapshotInput) {
      return importLegacySnapshotTransaction.immediate(input);
    },
    setCollectionMessageId(reportId: string, ticketChannelId: string, messageId: string) {
      const report = getReportById(reportId);
      if (!report) return false;
      const updatedAt = nextIsoTimestamp(report.updatedAt);
      return updateCollectionMessageStatement.run(
        messageId, updatedAt, reportId, ticketChannelId,
      ).changes === 1;
    },
    addEvidence(context: { reportId: string; ticketChannelId: string; guildId: string; authorId: string }, items: NewDenunciaEvidence[]) {
      const result = addEvidenceTransaction.immediate(context, items);
      if (result.kind === "recorded" && result.inserted > 0) triggerDenunciaEvidenceSync();
      return result;
    },
    countEvidence(reportId: string) {
      return (countEvidenceStatement.get(reportId) as { count: number }).count;
    },
    listEvidence(reportId: string) {
      return (listEvidenceStatement.all(reportId) as DenunciaEvidenceRow[]).map(toEvidence);
    },
    getEvidenceById(reportId: string, evidenceId: number) {
      const row = getEvidenceByIdStatement.get(reportId, evidenceId) as DenunciaEvidenceRow | undefined;
      return row ? toEvidence(row) : undefined;
    },
    finalize(context: { reportId: string; ticketChannelId: string; guildId: string; authorId: string }) {
      const result = finalizeTransaction.immediate(context);
      if (result.kind === "finalized") triggerDenunciaEvidenceSync();
      return result;
    },
    getEvidenceSyncOutboxEntry(reportId: string) {
      return toOutboxEntry(getOutboxStatement.get(reportId) as DenunciaEvidenceSyncOutboxRow | undefined);
    },
    listEligibleEvidenceSyncEntries(nowIso: string, limit = 25) {
      return (listEligibleOutboxStatement.all(nowIso, limit) as DenunciaEvidenceSyncOutboxRow[])
        .map((row) => toOutboxEntry(row)!);
    },
    markEvidenceSyncSucceeded(reportId: string, version: number) {
      return deleteOutboxCasStatement.run(reportId, version).changes === 1;
    },
    markEvidenceSyncRetry(
      reportId: string,
      version: number,
      attemptCount: number,
      nextAttemptAt: string,
      errorCode: string,
      modifiedAt = new Date().toISOString(),
    ) {
      return retryOutboxCasStatement.run(
        attemptCount, nextAttemptAt, errorCode, modifiedAt, reportId, version,
      ).changes === 1;
    },
    markEvidenceSyncPermanentFailure(
      reportId: string,
      version: number,
      attemptCount: number,
      errorCode: string,
      modifiedAt = new Date().toISOString(),
    ) {
      return failOutboxCasStatement.run(
        attemptCount, errorCode, modifiedAt, reportId, version,
      ).changes === 1;
    },
    getUserVersion() {
      return database.pragma("user_version", { simple: true }) as number;
    },
    close() {
      database.close();
    },
  };
}

const defaultDatabasePath = getSqliteDatabasePath();
export const denunciaEvidenceStore = createDenunciaEvidenceStore(defaultDatabasePath);
export type DenunciaEvidenceStore = ReturnType<typeof createDenunciaEvidenceStore>;
