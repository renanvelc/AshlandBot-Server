import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { getSqliteDatabasePath } from "../config/runtimeEnvironment.js";

export type ServiceKind = "ticket" | "proposal";
export type DenunciaReportStatus = "OPEN" | "IN_ANALYSIS" | "COMPLETED";

export interface ServiceAssignment {
  channelId: string;
  guildId: string;
  serviceKind: ServiceKind;
  ticketType: string | null;
  denunciaReportId: string | null;
  denunciaReportStatus: DenunciaReportStatus | null;
  requesterUserId: string | null;
  originalChannelName: string;
  mainMessageId: string;
  assignedStaffId: string | null;
  assignedRoleId: string | null;
  assignedRoleOverwriteCreated: boolean;
  isClosing: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterServiceInput {
  channelId: string;
  guildId: string;
  serviceKind: ServiceKind;
  ticketType?: string | null;
  denunciaReportId?: string | null;
  denunciaReportStatus?: DenunciaReportStatus | null;
  requesterUserId: string;
  originalChannelName: string;
  mainMessageId: string;
  assignedRoleId?: string | null;
  assignedRoleOverwriteCreated?: boolean;
}

export interface AssignmentMutationResult {
  assignment: ServiceAssignment;
  changed: boolean;
}

export const SERVICE_NOTIFICATION_COOLDOWN_SECONDS = 300;
export const SERVICE_NOTIFICATION_RESERVATION_TTL_SECONDS = 300;

export type NotificationAuthorization =
  | { kind: "assigned_staff" }
  | { kind: "assigned_role"; roleId: string }
  | { kind: "general_staff" };

export interface ReserveNotificationInput {
  channelId: string;
  guildId: string;
  serviceKind: ServiceKind;
  staffUserId: string;
  authorization: NotificationAuthorization;
  now: number;
}

export interface NotificationReservation {
  channelId: string;
  guildId: string;
  requesterUserId: string;
  staffUserId: string;
  token: string;
  reservedAt: number;
  expiresAt: number;
}

export type ReserveNotificationResult =
  | { status: "reserved"; reservation: NotificationReservation }
  | { status: "assignment_not_found" }
  | { status: "context_mismatch" }
  | { status: "missing_requester" }
  | { status: "self_notification" }
  | { status: "unauthorized" }
  | { status: "closing" }
  | { status: "cooldown"; nextAllowedAt: number }
  | { status: "reservation_active"; reservationExpiresAt: number };

export type CompleteNotificationResult =
  | { status: "completed"; sentAt: number; nextAllowedAt: number; historyId: number }
  | { status: "invalid_reservation" }
  | { status: "reservation_expired" };

export type ReleaseNotificationResult =
  | { status: "released" }
  | { status: "invalid_reservation" };

export interface NotificationHistoryEntry {
  id: number;
  channelId: string;
  guildId: string;
  requesterUserId: string;
  staffUserId: string;
  sentAt: number;
}

export type BeginClosingResult =
  | { assignment: ServiceAssignment; changed: true; reason: "started" }
  | {
      assignment: ServiceAssignment;
      changed: false;
      reason: "active_notification" | "state_changed";
    };

export interface RouteToRoleResult extends AssignmentMutationResult {
  previousRoleId: string | null;
  previousRoleOverwriteCreated: boolean;
}

interface ServiceAssignmentRow {
  channel_id: string;
  guild_id: string;
  service_kind: ServiceKind;
  ticket_type: string | null;
  denuncia_report_id: string | null;
  denuncia_report_status: DenunciaReportStatus | null;
  requester_user_id: string | null;
  original_channel_name: string;
  main_message_id: string;
  assigned_staff_id: string | null;
  assigned_role_id: string | null;
  assigned_role_overwrite_created: 0 | 1;
  is_closing: 0 | 1;
  created_at: string;
  updated_at: string;
}

interface NotificationStateRow {
  channel_id: string;
  guild_id: string;
  last_success_at: number | null;
  reservation_token: string | null;
  reserved_by_staff_id: string | null;
  reserved_requester_user_id: string | null;
  reserved_at: number | null;
  reservation_expires_at: number | null;
}

interface NotificationHistoryRow {
  id: number;
  channel_id: string;
  guild_id: string;
  requester_user_id: string;
  staff_user_id: string;
  sent_at: number;
}

const databasePath = getSqliteDatabasePath();
mkdirSync(dirname(databasePath), { recursive: true });

const database = new Database(databasePath);
database.pragma("journal_mode = WAL");
database.pragma("foreign_keys = ON");
database.pragma("busy_timeout = 5000");
database.exec(`
  CREATE TABLE IF NOT EXISTS service_assignments (
    channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    service_kind TEXT NOT NULL CHECK(service_kind IN ('ticket', 'proposal')),
    ticket_type TEXT,
    denuncia_report_id TEXT,
    denuncia_report_status TEXT
      CHECK(denuncia_report_status IN ('OPEN', 'IN_ANALYSIS', 'COMPLETED')),
    requester_user_id TEXT NULL,
    original_channel_name TEXT NOT NULL,
    main_message_id TEXT NOT NULL UNIQUE,
    assigned_staff_id TEXT,
    assigned_role_id TEXT,
    assigned_role_overwrite_created INTEGER NOT NULL DEFAULT 0
      CHECK(assigned_role_overwrite_created IN (0, 1)),
    is_closing INTEGER NOT NULL DEFAULT 0 CHECK(is_closing IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_service_assignments_assigned_staff
    ON service_assignments (guild_id, assigned_staff_id);

  CREATE INDEX IF NOT EXISTS idx_service_assignments_original_name
    ON service_assignments (guild_id, service_kind, original_channel_name);
`);

interface TableColumnRow {
  name: string;
}

export function migrateServiceAssignmentsSchema(
  targetDatabase: Database.Database,
): void {
  const migrateServiceAssignments = targetDatabase.transaction(() => {
    const assignmentColumns = new Set(
      (targetDatabase.prepare("PRAGMA table_info(service_assignments)").all() as TableColumnRow[])
      .map((column) => column.name),
    );

    if (!assignmentColumns.has("assigned_role_id")) {
      targetDatabase.exec("ALTER TABLE service_assignments ADD COLUMN assigned_role_id TEXT");
    }

    if (!assignmentColumns.has("assigned_role_overwrite_created")) {
      targetDatabase.exec(`
        ALTER TABLE service_assignments
        ADD COLUMN assigned_role_overwrite_created INTEGER NOT NULL DEFAULT 0
          CHECK(assigned_role_overwrite_created IN (0, 1))
      `);
    }

    if (!assignmentColumns.has("is_closing")) {
      targetDatabase.exec(`
        ALTER TABLE service_assignments
        ADD COLUMN is_closing INTEGER NOT NULL DEFAULT 0
          CHECK(is_closing IN (0, 1))
      `);
    }

    if (!assignmentColumns.has("denuncia_report_id")) {
      targetDatabase.exec("ALTER TABLE service_assignments ADD COLUMN denuncia_report_id TEXT");
    }

    if (!assignmentColumns.has("denuncia_report_status")) {
      targetDatabase.exec(`
        ALTER TABLE service_assignments
        ADD COLUMN denuncia_report_status TEXT
          CHECK(denuncia_report_status IN ('OPEN', 'IN_ANALYSIS', 'COMPLETED'))
      `);
    }

    if (!assignmentColumns.has("requester_user_id")) {
      targetDatabase.exec(
        "ALTER TABLE service_assignments ADD COLUMN requester_user_id TEXT NULL",
      );
    }
  });

  migrateServiceAssignments.immediate();
}

export function migrateServiceNotificationSchema(
  targetDatabase: Database.Database,
): void {
  const migrateNotifications = targetDatabase.transaction(() => {
    targetDatabase.exec(`
      CREATE TABLE IF NOT EXISTS service_notification_state (
        channel_id TEXT PRIMARY KEY,
        guild_id TEXT NOT NULL,
        last_success_at INTEGER NULL CHECK(last_success_at IS NULL OR last_success_at >= 0),
        reservation_token TEXT NULL UNIQUE,
        reserved_by_staff_id TEXT NULL,
        reserved_requester_user_id TEXT NULL,
        reserved_at INTEGER NULL CHECK(reserved_at IS NULL OR reserved_at >= 0),
        reservation_expires_at INTEGER NULL
          CHECK(reservation_expires_at IS NULL OR reservation_expires_at >= 0),
        CHECK (
          (reservation_token IS NULL
            AND reserved_by_staff_id IS NULL
            AND reserved_requester_user_id IS NULL
            AND reserved_at IS NULL
            AND reservation_expires_at IS NULL)
          OR
          (reservation_token IS NOT NULL
            AND reserved_by_staff_id IS NOT NULL
            AND reserved_requester_user_id IS NOT NULL
            AND reserved_at IS NOT NULL
            AND reservation_expires_at IS NOT NULL
            AND reservation_expires_at > reserved_at)
        )
      );

      CREATE TABLE IF NOT EXISTS service_notification_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        requester_user_id TEXT NOT NULL,
        staff_user_id TEXT NOT NULL,
        sent_at INTEGER NOT NULL CHECK(sent_at >= 0)
      );

      CREATE INDEX IF NOT EXISTS idx_service_notification_history_channel
        ON service_notification_history (channel_id, sent_at);

      CREATE INDEX IF NOT EXISTS idx_service_notification_history_guild
        ON service_notification_history (guild_id, sent_at);
    `);
  });

  migrateNotifications.immediate();
}

migrateServiceAssignmentsSchema(database);
migrateServiceNotificationSchema(database);
database.prepare(`
  UPDATE service_assignments
  SET is_closing = 0, updated_at = CURRENT_TIMESTAMP
  WHERE is_closing = 1
`).run();

function toAssignment(row: ServiceAssignmentRow | undefined): ServiceAssignment | undefined {
  if (!row) {
    return undefined;
  }

  return {
    channelId: row.channel_id,
    guildId: row.guild_id,
    serviceKind: row.service_kind,
    ticketType: row.ticket_type,
    denunciaReportId: row.denuncia_report_id,
    denunciaReportStatus: row.denuncia_report_status,
    requesterUserId: row.requester_user_id,
    originalChannelName: row.original_channel_name,
    mainMessageId: row.main_message_id,
    assignedStaffId: row.assigned_staff_id,
    assignedRoleId: row.assigned_role_id,
    assignedRoleOverwriteCreated: row.assigned_role_overwrite_created === 1,
    isClosing: row.is_closing === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function requireUnixTimestamp(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${field} deve ser um timestamp Unix inteiro não negativo.`);
  }
}

function isNotificationAuthorized(
  assignment: ServiceAssignment,
  staffUserId: string,
  authorization: NotificationAuthorization,
): boolean {
  if (assignment.assignedStaffId) {
    return (
      assignment.assignedStaffId === staffUserId &&
      authorization.kind === "assigned_staff"
    );
  }

  if (assignment.assignedRoleId) {
    return (
      authorization.kind === "assigned_role" &&
      authorization.roleId === assignment.assignedRoleId
    );
  }

  return authorization.kind === "general_staff";
}

function toHistoryEntry(row: NotificationHistoryRow): NotificationHistoryEntry {
  return {
    id: row.id,
    channelId: row.channel_id,
    guildId: row.guild_id,
    requesterUserId: row.requester_user_id,
    staffUserId: row.staff_user_id,
    sentAt: row.sent_at,
  };
}

export interface ServiceNotificationStoreOptions {
  createToken?: () => string;
  reservationTtlSeconds?: number;
  cooldownSeconds?: number;
}

export function createServiceNotificationStore(
  targetDatabase: Database.Database,
  options: ServiceNotificationStoreOptions = {},
) {
  const createToken = options.createToken ?? randomUUID;
  const reservationTtlSeconds =
    options.reservationTtlSeconds ?? SERVICE_NOTIFICATION_RESERVATION_TTL_SECONDS;
  const cooldownSeconds =
    options.cooldownSeconds ?? SERVICE_NOTIFICATION_COOLDOWN_SECONDS;

  if (!Number.isSafeInteger(reservationTtlSeconds) || reservationTtlSeconds <= 0) {
    throw new TypeError("reservationTtlSeconds deve ser um inteiro positivo.");
  }
  if (!Number.isSafeInteger(cooldownSeconds) || cooldownSeconds <= 0) {
    throw new TypeError("cooldownSeconds deve ser um inteiro positivo.");
  }

  const getAssignment = targetDatabase.prepare(`
    SELECT * FROM service_assignments WHERE channel_id = ?
  `);
  const getState = targetDatabase.prepare(`
    SELECT * FROM service_notification_state WHERE channel_id = ?
  `);
  const clearExpiredReservation = targetDatabase.prepare(`
    UPDATE service_notification_state
    SET reservation_token = NULL,
        reserved_by_staff_id = NULL,
        reserved_requester_user_id = NULL,
        reserved_at = NULL,
        reservation_expires_at = NULL
    WHERE channel_id = ?
      AND reservation_token IS NOT NULL
      AND reservation_expires_at <= ?
  `);
  const reserve = targetDatabase.prepare(`
    INSERT INTO service_notification_state (
      channel_id, guild_id, last_success_at, reservation_token,
      reserved_by_staff_id, reserved_requester_user_id,
      reserved_at, reservation_expires_at
    ) VALUES (
      @channelId, @guildId, NULL, @token,
      @staffUserId, @requesterUserId,
      @reservedAt, @expiresAt
    )
    ON CONFLICT(channel_id) DO UPDATE SET
      reservation_token = excluded.reservation_token,
      reserved_by_staff_id = excluded.reserved_by_staff_id,
      reserved_requester_user_id = excluded.reserved_requester_user_id,
      reserved_at = excluded.reserved_at,
      reservation_expires_at = excluded.reservation_expires_at
    WHERE service_notification_state.guild_id = excluded.guild_id
      AND service_notification_state.reservation_token IS NULL
  `);
  const complete = targetDatabase.prepare(`
    UPDATE service_notification_state
    SET last_success_at = @sentAt,
        reservation_token = NULL,
        reserved_by_staff_id = NULL,
        reserved_requester_user_id = NULL,
        reserved_at = NULL,
        reservation_expires_at = NULL
    WHERE channel_id = @channelId
      AND guild_id = @guildId
      AND reservation_token = @token
      AND reservation_expires_at > @sentAt
  `);
  const release = targetDatabase.prepare(`
    UPDATE service_notification_state
    SET reservation_token = NULL,
        reserved_by_staff_id = NULL,
        reserved_requester_user_id = NULL,
        reserved_at = NULL,
        reservation_expires_at = NULL
    WHERE channel_id = @channelId
      AND guild_id = @guildId
      AND reservation_token = @token
  `);
  const insertHistory = targetDatabase.prepare(`
    INSERT INTO service_notification_history (
      channel_id, guild_id, requester_user_id, staff_user_id, sent_at
    ) VALUES (?, ?, ?, ?, ?)
  `);
  const listHistory = targetDatabase.prepare(`
    SELECT * FROM service_notification_history
    WHERE channel_id = ?
    ORDER BY id ASC
  `);

  const reserveTransaction = targetDatabase.transaction(
    (input: ReserveNotificationInput): ReserveNotificationResult => {
      requireUnixTimestamp(input.now, "now");
      const assignment = toAssignment(
        getAssignment.get(input.channelId) as ServiceAssignmentRow | undefined,
      );

      if (!assignment) return { status: "assignment_not_found" };
      if (
        assignment.guildId !== input.guildId ||
        assignment.serviceKind !== input.serviceKind
      ) {
        return { status: "context_mismatch" };
      }
      if (!assignment.requesterUserId) return { status: "missing_requester" };
      if (assignment.requesterUserId === input.staffUserId) {
        return { status: "self_notification" };
      }
      if (!isNotificationAuthorized(assignment, input.staffUserId, input.authorization)) {
        return { status: "unauthorized" };
      }
      if (assignment.isClosing) return { status: "closing" };

      clearExpiredReservation.run(input.channelId, input.now);
      const state = getState.get(input.channelId) as NotificationStateRow | undefined;
      if (state && state.guild_id !== input.guildId) {
        return { status: "context_mismatch" };
      }
      if (
        state?.reservation_token &&
        state.reservation_expires_at !== null &&
        state.reservation_expires_at > input.now
      ) {
        return {
          status: "reservation_active",
          reservationExpiresAt: state.reservation_expires_at,
        };
      }

      if (state?.last_success_at !== null && state?.last_success_at !== undefined) {
        const nextAllowedAt = state.last_success_at + cooldownSeconds;
        if (input.now < nextAllowedAt) {
          return { status: "cooldown", nextAllowedAt };
        }
      }

      const token = createToken();
      if (!token) throw new Error("O gerador de token retornou um token vazio.");
      const expiresAt = input.now + reservationTtlSeconds;
      const result = reserve.run({
        channelId: input.channelId,
        guildId: input.guildId,
        token,
        staffUserId: input.staffUserId,
        requesterUserId: assignment.requesterUserId,
        reservedAt: input.now,
        expiresAt,
      });
      if (result.changes !== 1) {
        throw new Error(`Não foi possível reservar a notificação do canal ${input.channelId}.`);
      }

      return {
        status: "reserved",
        reservation: {
          channelId: input.channelId,
          guildId: input.guildId,
          requesterUserId: assignment.requesterUserId,
          staffUserId: input.staffUserId,
          token,
          reservedAt: input.now,
          expiresAt,
        },
      };
    },
  );

  const completeTransaction = targetDatabase.transaction(
    (
      channelId: string,
      guildId: string,
      token: string,
      sentAt: number,
    ): CompleteNotificationResult => {
      requireUnixTimestamp(sentAt, "sentAt");
      const state = getState.get(channelId) as NotificationStateRow | undefined;
      if (!state || state.guild_id !== guildId || state.reservation_token !== token) {
        return { status: "invalid_reservation" };
      }
      if (
        state.reservation_expires_at === null ||
        state.reservation_expires_at <= sentAt
      ) {
        clearExpiredReservation.run(channelId, sentAt);
        return { status: "reservation_expired" };
      }

      if (!state.reserved_by_staff_id || !state.reserved_requester_user_id) {
        throw new Error(`A reserva do canal ${channelId} está incompleta.`);
      }

      const updateResult = complete.run({ channelId, guildId, token, sentAt });
      if (updateResult.changes !== 1) return { status: "invalid_reservation" };

      const historyResult = insertHistory.run(
        channelId,
        guildId,
        state.reserved_requester_user_id,
        state.reserved_by_staff_id,
        sentAt,
      );

      return {
        status: "completed",
        sentAt,
        nextAllowedAt: sentAt + cooldownSeconds,
        historyId: Number(historyResult.lastInsertRowid),
      };
    },
  );

  const releaseTransaction = targetDatabase.transaction(
    (channelId: string, guildId: string, token: string): ReleaseNotificationResult => {
      const result = release.run({ channelId, guildId, token });
      return result.changes === 1
        ? { status: "released" }
        : { status: "invalid_reservation" };
    },
  );

  return {
    reserveNotification(input: ReserveNotificationInput): ReserveNotificationResult {
      return reserveTransaction.immediate(input);
    },
    completeNotification(
      channelId: string,
      guildId: string,
      token: string,
      sentAt: number,
    ): CompleteNotificationResult {
      return completeTransaction.immediate(channelId, guildId, token, sentAt);
    },
    releaseNotification(
      channelId: string,
      guildId: string,
      token: string,
    ): ReleaseNotificationResult {
      return releaseTransaction.immediate(channelId, guildId, token);
    },
    listHistory(channelId: string): NotificationHistoryEntry[] {
      return (listHistory.all(channelId) as NotificationHistoryRow[]).map(toHistoryEntry);
    },
  };
}

export function beginClosingWithNotificationGuard(
  targetDatabase: Database.Database,
  channelId: string,
  staffUserId: string,
  now: number,
): BeginClosingResult {
  requireUnixTimestamp(now, "now");
  const transaction = targetDatabase.transaction((): BeginClosingResult => {
    targetDatabase.prepare(`
      UPDATE service_notification_state
      SET reservation_token = NULL,
          reserved_by_staff_id = NULL,
          reserved_requester_user_id = NULL,
          reserved_at = NULL,
          reservation_expires_at = NULL
      WHERE channel_id = ?
        AND reservation_token IS NOT NULL
        AND reservation_expires_at <= ?
    `).run(channelId, now);

    const result = targetDatabase.prepare(`
      UPDATE service_assignments
      SET is_closing = 1, updated_at = CURRENT_TIMESTAMP
      WHERE channel_id = ?
        AND assigned_staff_id = ?
        AND is_closing = 0
        AND NOT EXISTS (
          SELECT 1
          FROM service_notification_state
          WHERE channel_id = ?
            AND reservation_token IS NOT NULL
            AND reservation_expires_at > ?
        )
    `).run(channelId, staffUserId, channelId, now);

    const assignment = toAssignment(
      targetDatabase.prepare(`
        SELECT * FROM service_assignments WHERE channel_id = ?
      `).get(channelId) as ServiceAssignmentRow | undefined,
    );
    if (!assignment) {
      throw new Error(`Atendimento não encontrado para o canal ${channelId}.`);
    }
    if (result.changes === 1) {
      return { assignment, changed: true, reason: "started" };
    }

    const activeReservation = targetDatabase.prepare(`
      SELECT 1
      FROM service_notification_state
      WHERE channel_id = ?
        AND reservation_token IS NOT NULL
        AND reservation_expires_at > ?
    `).get(channelId, now);
    const otherwiseClosable =
      assignment.assignedStaffId === staffUserId && !assignment.isClosing;

    return {
      assignment,
      changed: false,
      reason: otherwiseClosable && activeReservation
        ? "active_notification"
        : "state_changed",
    };
  });

  return transaction.immediate();
}

const getByChannelStatement = database.prepare(`
  SELECT *
  FROM service_assignments
  WHERE channel_id = ?
`);

const insertServiceStatement = database.prepare(`
  INSERT OR IGNORE INTO service_assignments
    (
      channel_id,
      guild_id,
      service_kind,
      ticket_type,
      denuncia_report_id,
      denuncia_report_status,
      requester_user_id,
      original_channel_name,
      main_message_id,
      assigned_role_id,
      assigned_role_overwrite_created
    )
  VALUES
    (
      @channelId,
      @guildId,
      @serviceKind,
      @ticketType,
      @denunciaReportId,
      @denunciaReportStatus,
      @requesterUserId,
      @originalChannelName,
      @mainMessageId,
      @assignedRoleId,
      @assignedRoleOverwriteCreated
    )
`);

const findByOriginalNameStatement = database.prepare(`
  SELECT *
  FROM service_assignments
  WHERE guild_id = ? AND service_kind = ? AND original_channel_name = ?
  ORDER BY created_at DESC
`);

const claimStatement = database.prepare(`
  UPDATE service_assignments
  SET assigned_staff_id = ?, updated_at = CURRENT_TIMESTAMP
  WHERE channel_id = ?
    AND assigned_staff_id IS NULL
    AND assigned_role_id IS ?
    AND is_closing = 0
`);

const routeToRoleStatement = database.prepare(`
  UPDATE service_assignments
  SET assigned_staff_id = NULL,
      assigned_role_id = ?,
      assigned_role_overwrite_created = CASE
        WHEN assigned_role_id = ? THEN assigned_role_overwrite_created
        ELSE 0
      END,
      updated_at = CURRENT_TIMESTAMP
  WHERE channel_id = ? AND assigned_staff_id = ? AND is_closing = 0
`);

const markRoleOverwriteCreatedStatement = database.prepare(`
  UPDATE service_assignments
  SET assigned_role_overwrite_created = 1, updated_at = CURRENT_TIMESTAMP
  WHERE channel_id = ?
    AND assigned_staff_id IS NULL
    AND assigned_role_id = ?
`);

const cancelClosingStatement = database.prepare(`
  UPDATE service_assignments
  SET is_closing = 0, updated_at = CURRENT_TIMESTAMP
  WHERE channel_id = ? AND assigned_staff_id = ? AND is_closing = 1
`);

const deleteStatement = database.prepare(`
  DELETE FROM service_assignments
  WHERE channel_id = ?
`);

const updateDenunciaReportStatusStatement = database.prepare(`
  UPDATE service_assignments
  SET denuncia_report_status = ?, updated_at = CURRENT_TIMESTAMP
  WHERE channel_id = ?
    AND service_kind = 'ticket'
    AND ticket_type = 'denuncia'
    AND denuncia_report_id = ?
`);

function getByChannelId(channelId: string): ServiceAssignment | undefined {
  return toAssignment(getByChannelStatement.get(channelId) as ServiceAssignmentRow | undefined);
}

const registerServiceTransaction = database.transaction(
  (input: RegisterServiceInput): ServiceAssignment => {
    insertServiceStatement.run({
      ...input,
      ticketType: input.ticketType ?? null,
      denunciaReportId: input.denunciaReportId ?? null,
      denunciaReportStatus: input.denunciaReportStatus ?? null,
      assignedRoleId: input.assignedRoleId ?? null,
      assignedRoleOverwriteCreated: input.assignedRoleOverwriteCreated ? 1 : 0,
    });

    const assignment = getByChannelId(input.channelId);
    if (!assignment) {
      throw new Error(`Não foi possível registrar o atendimento do canal ${input.channelId}.`);
    }

    if (
      assignment.guildId !== input.guildId ||
      assignment.serviceKind !== input.serviceKind ||
      assignment.requesterUserId !== input.requesterUserId ||
      assignment.originalChannelName !== input.originalChannelName ||
      assignment.mainMessageId !== input.mainMessageId
    ) {
      throw new Error(`O canal ${input.channelId} já possui um atendimento incompatível registrado.`);
    }

    return assignment;
  },
);

export const serviceAssignmentStore = {
  registerService(input: RegisterServiceInput): ServiceAssignment {
    return registerServiceTransaction(input);
  },

  getByChannelId,

  findByOriginalChannelName(
    guildId: string,
    serviceKind: ServiceKind,
    originalChannelName: string,
  ): ServiceAssignment[] {
    const rows = findByOriginalNameStatement.all(
      guildId,
      serviceKind,
      originalChannelName,
    ) as ServiceAssignmentRow[];

    return rows.map((row) => toAssignment(row) as ServiceAssignment);
  },

  claim(
    channelId: string,
    staffUserId: string,
    expectedRoleId: string | null,
  ): AssignmentMutationResult {
    const result = claimStatement.run(staffUserId, channelId, expectedRoleId);
    const assignment = getByChannelId(channelId);

    if (!assignment) {
      throw new Error(`Atendimento não encontrado para o canal ${channelId}.`);
    }

    return { assignment, changed: result.changes === 1 };
  },

  routeToRole(
    channelId: string,
    currentStaffUserId: string,
    roleId: string,
  ): RouteToRoleResult {
    const previousAssignment = getByChannelId(channelId);
    if (!previousAssignment) {
      throw new Error(`Atendimento não encontrado para o canal ${channelId}.`);
    }

    const result = routeToRoleStatement.run(
      roleId,
      roleId,
      channelId,
      currentStaffUserId,
    );
    const assignment = getByChannelId(channelId);

    if (!assignment) {
      throw new Error(`Atendimento não encontrado para o canal ${channelId}.`);
    }

    return {
      assignment,
      changed: result.changes === 1,
      previousRoleId: previousAssignment.assignedRoleId,
      previousRoleOverwriteCreated: previousAssignment.assignedRoleOverwriteCreated,
    };
  },

  markRoleOverwriteCreated(channelId: string, roleId: string): boolean {
    return markRoleOverwriteCreatedStatement.run(channelId, roleId).changes === 1;
  },

  beginClosing(
    channelId: string,
    staffUserId: string,
    now = Math.floor(Date.now() / 1_000),
  ): BeginClosingResult {
    return beginClosingWithNotificationGuard(database, channelId, staffUserId, now);
  },

  cancelClosing(channelId: string, staffUserId: string): boolean {
    return cancelClosingStatement.run(channelId, staffUserId).changes === 1;
  },

  updateDenunciaReportStatus(
    channelId: string,
    reportId: string,
    status: DenunciaReportStatus,
  ): boolean {
    return updateDenunciaReportStatusStatement.run(status, channelId, reportId).changes === 1;
  },

  remove(channelId: string): boolean {
    return deleteStatement.run(channelId).changes === 1;
  },
};

export const serviceNotificationStore = createServiceNotificationStore(database);
