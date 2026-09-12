import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export type ServiceKind = "ticket" | "proposal";
export type DenunciaReportStatus = "OPEN" | "IN_ANALYSIS" | "COMPLETED";

export interface ServiceAssignment {
  channelId: string;
  guildId: string;
  serviceKind: ServiceKind;
  ticketType: string | null;
  denunciaReportId: string | null;
  denunciaReportStatus: DenunciaReportStatus | null;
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
  originalChannelName: string;
  mainMessageId: string;
  assignedRoleId?: string | null;
  assignedRoleOverwriteCreated?: boolean;
}

export interface AssignmentMutationResult {
  assignment: ServiceAssignment;
  changed: boolean;
}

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
  original_channel_name: string;
  main_message_id: string;
  assigned_staff_id: string | null;
  assigned_role_id: string | null;
  assigned_role_overwrite_created: 0 | 1;
  is_closing: 0 | 1;
  created_at: string;
  updated_at: string;
}

const databasePath = join(process.cwd(), "data", "ashlandbot.sqlite");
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

const migrateServiceAssignments = database.transaction(() => {
  const assignmentColumns = new Set(
    (database.prepare("PRAGMA table_info(service_assignments)").all() as TableColumnRow[])
      .map((column) => column.name),
  );

  if (!assignmentColumns.has("assigned_role_id")) {
    database.exec("ALTER TABLE service_assignments ADD COLUMN assigned_role_id TEXT");
  }

  if (!assignmentColumns.has("assigned_role_overwrite_created")) {
    database.exec(`
      ALTER TABLE service_assignments
      ADD COLUMN assigned_role_overwrite_created INTEGER NOT NULL DEFAULT 0
        CHECK(assigned_role_overwrite_created IN (0, 1))
    `);
  }

  if (!assignmentColumns.has("is_closing")) {
    database.exec(`
      ALTER TABLE service_assignments
      ADD COLUMN is_closing INTEGER NOT NULL DEFAULT 0
        CHECK(is_closing IN (0, 1))
    `);
  }

  if (!assignmentColumns.has("denuncia_report_id")) {
    database.exec("ALTER TABLE service_assignments ADD COLUMN denuncia_report_id TEXT");
  }

  if (!assignmentColumns.has("denuncia_report_status")) {
    database.exec(`
      ALTER TABLE service_assignments
      ADD COLUMN denuncia_report_status TEXT
        CHECK(denuncia_report_status IN ('OPEN', 'IN_ANALYSIS', 'COMPLETED'))
    `);
  }
});

migrateServiceAssignments.immediate();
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

const beginClosingStatement = database.prepare(`
  UPDATE service_assignments
  SET is_closing = 1, updated_at = CURRENT_TIMESTAMP
  WHERE channel_id = ? AND assigned_staff_id = ? AND is_closing = 0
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

  beginClosing(channelId: string, staffUserId: string): AssignmentMutationResult {
    const result = beginClosingStatement.run(channelId, staffUserId);
    const assignment = getByChannelId(channelId);

    if (!assignment) {
      throw new Error(`Atendimento não encontrado para o canal ${channelId}.`);
    }

    return { assignment, changed: result.changes === 1 };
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
