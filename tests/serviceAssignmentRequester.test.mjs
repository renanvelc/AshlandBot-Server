import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { migrateServiceAssignmentsSchema } from "../dist/data/serviceAssignmentStore.js";

function createLegacyDatabase(path) {
  const database = new Database(path);
  database.exec(`
    CREATE TABLE service_assignments (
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

    INSERT INTO service_assignments (
      channel_id, guild_id, service_kind, ticket_type,
      denuncia_report_id, denuncia_report_status,
      original_channel_name, main_message_id,
      assigned_staff_id, assigned_role_id,
      assigned_role_overwrite_created, is_closing
    ) VALUES (
      'legacy-channel', 'legacy-guild', 'ticket', 'denuncia',
      'legacy-report', 'IN_ANALYSIS',
      'denuncia-legada', 'legacy-message',
      'legacy-staff', 'legacy-role', 1, 1
    );
  `);
  return database;
}

test("migração adiciona requester_user_id anulável sem alterar assignment legado", () => {
  const directory = mkdtempSync(join(tmpdir(), "ashland-requester-migration-"));
  const path = join(directory, "legacy.sqlite");
  let database = createLegacyDatabase(path);

  try {
    migrateServiceAssignmentsSchema(database);
    migrateServiceAssignmentsSchema(database);

    const requesterColumn = database.prepare(
      "PRAGMA table_info(service_assignments)",
    ).all().find(({ name }) => name === "requester_user_id");
    assert.ok(requesterColumn);
    assert.equal(requesterColumn.type, "TEXT");
    assert.equal(requesterColumn.notnull, 0);

    const migrated = database.prepare(
      "SELECT * FROM service_assignments WHERE channel_id = ?",
    ).get("legacy-channel");
    assert.equal(migrated.requester_user_id, null);
    assert.equal(migrated.assigned_staff_id, "legacy-staff");
    assert.equal(migrated.assigned_role_id, "legacy-role");
    assert.equal(migrated.assigned_role_overwrite_created, 1);
    assert.equal(migrated.denuncia_report_id, "legacy-report");
    assert.equal(migrated.denuncia_report_status, "IN_ANALYSIS");
    assert.equal(migrated.is_closing, 1);

    database.close();
    database = new Database(path, { readonly: true });
    const reopened = database.prepare(
      "SELECT requester_user_id, assigned_staff_id, assigned_role_id, is_closing " +
        "FROM service_assignments WHERE channel_id = ?",
    ).get("legacy-channel");
    assert.deepEqual(reopened, {
      requester_user_id: null,
      assigned_staff_id: "legacy-staff",
      assigned_role_id: "legacy-role",
      is_closing: 1,
    });
  } finally {
    if (database.open) database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
