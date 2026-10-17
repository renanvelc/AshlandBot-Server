import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import {
  beginClosingWithNotificationGuard,
  createServiceNotificationStore,
  migrateServiceNotificationSchema,
  SERVICE_NOTIFICATION_COOLDOWN_SECONDS,
  SERVICE_NOTIFICATION_RESERVATION_TTL_SECONDS,
} from "../dist/data/serviceAssignmentStore.js";

function createDatabase(path) {
  const database = new Database(path);
  database.pragma("journal_mode = WAL");
  database.pragma("busy_timeout = 5000");
  database.exec(`
    CREATE TABLE service_assignments (
      channel_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      service_kind TEXT NOT NULL CHECK(service_kind IN ('ticket', 'proposal')),
      ticket_type TEXT,
      denuncia_report_id TEXT,
      denuncia_report_status TEXT,
      requester_user_id TEXT NULL,
      original_channel_name TEXT NOT NULL,
      main_message_id TEXT NOT NULL UNIQUE,
      assigned_staff_id TEXT,
      assigned_role_id TEXT,
      assigned_role_overwrite_created INTEGER NOT NULL DEFAULT 0,
      is_closing INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  migrateServiceNotificationSchema(database);
  return database;
}

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "ashland-notification-"));
  const path = join(directory, "test.sqlite");
  const database = createDatabase(path);
  const tokens = ["token-1", "token-2", "token-3", "token-4"];
  const store = createServiceNotificationStore(database, {
    createToken: () => tokens.shift() ?? "token-extra",
  });
  t.after(() => {
    if (database.open) database.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { database, directory, path, store };
}

function insertAssignment(database, overrides = {}) {
  const value = {
    channelId: "channel-1",
    guildId: "guild-1",
    serviceKind: "ticket",
    requesterUserId: "requester-1",
    staffUserId: "staff-1",
    roleId: null,
    isClosing: 0,
    ...overrides,
  };
  database.prepare(`
    INSERT INTO service_assignments (
      channel_id, guild_id, service_kind, ticket_type, requester_user_id,
      original_channel_name, main_message_id, assigned_staff_id,
      assigned_role_id, is_closing
    ) VALUES (?, ?, ?, 'suporte', ?, ?, ?, ?, ?, ?)
  `).run(
    value.channelId,
    value.guildId,
    value.serviceKind,
    value.requesterUserId,
    `ticket-${value.channelId}`,
    `message-${value.channelId}`,
    value.staffUserId,
    value.roleId,
    value.isClosing,
  );
  return value;
}

function reserve(store, overrides = {}) {
  return store.reserveNotification({
    channelId: "channel-1",
    guildId: "guild-1",
    serviceKind: "ticket",
    staffUserId: "staff-1",
    authorization: { kind: "assigned_staff" },
    now: 1_000,
    ...overrides,
  });
}

test("migração de notificações é idempotente e preserva assignments existentes", (t) => {
  const { database } = fixture(t);
  insertAssignment(database);

  migrateServiceNotificationSchema(database);
  migrateServiceNotificationSchema(database);

  assert.ok(database.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
  ).get("service_notification_state"));
  assert.ok(database.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
  ).get("service_notification_history"));
  assert.equal(database.prepare(
    "SELECT requester_user_id FROM service_assignments WHERE channel_id = ?",
  ).get("channel-1").requester_user_id, "requester-1");
});

test("reserva inicial captura autor persistido e bloqueia reserva duplicada", (t) => {
  const { database, store } = fixture(t);
  insertAssignment(database);

  const first = reserve(store);
  assert.equal(first.status, "reserved");
  assert.deepEqual(first.reservation, {
    channelId: "channel-1",
    guildId: "guild-1",
    requesterUserId: "requester-1",
    staffUserId: "staff-1",
    token: "token-1",
    reservedAt: 1_000,
    expiresAt: 1_000 + SERVICE_NOTIFICATION_RESERVATION_TTL_SECONDS,
  });
  assert.deepEqual(reserve(store, { staffUserId: "staff-2" }), {
    status: "unauthorized",
  });
  assert.deepEqual(reserve(store, { now: 1_001 }), {
    status: "reservation_active",
    reservationExpiresAt: 1_000 + SERVICE_NOTIFICATION_RESERVATION_TTL_SECONDS,
  });
});

test("duas instâncias concorrentes compartilham uma única reserva", (t) => {
  const { database, path, store } = fixture(t);
  insertAssignment(database, { staffUserId: null, roleId: "role-1" });
  const secondDatabase = new Database(path);
  secondDatabase.pragma("busy_timeout = 5000");
  const secondStore = createServiceNotificationStore(secondDatabase, {
    createToken: () => "other-token",
  });
  try {
    assert.equal(reserve(store, {
      authorization: { kind: "assigned_role", roleId: "role-1" },
    }).status, "reserved");
    assert.equal(reserve(secondStore, {
      staffUserId: "staff-2",
      authorization: { kind: "assigned_role", roleId: "role-1" },
    }).status, "reservation_active");
  } finally {
    secondDatabase.close();
  }
});

test("conclusão é atômica, cria histórico append-only e aplica cooldown inclusivo", (t) => {
  const { database, store } = fixture(t);
  insertAssignment(database);
  const first = reserve(store);
  assert.equal(first.status, "reserved");

  const completed = store.completeNotification(
    "channel-1", "guild-1", first.reservation.token, 1_010,
  );
  assert.deepEqual(completed, {
    status: "completed",
    sentAt: 1_010,
    nextAllowedAt: 1_010 + SERVICE_NOTIFICATION_COOLDOWN_SECONDS,
    historyId: 1,
  });
  assert.deepEqual(reserve(store, { now: 1_309 }), {
    status: "cooldown",
    nextAllowedAt: 1_310,
  });
  const exactBoundary = reserve(store, { now: 1_310 });
  assert.equal(exactBoundary.status, "reserved");
  assert.equal(store.completeNotification(
    "channel-1", "guild-1", exactBoundary.reservation.token, 1_311,
  ).status, "completed");
  assert.equal(store.listHistory("channel-1").length, 2);
});

test("cooldown e histórico persistem ao reabrir o SQLite", (t) => {
  const { database, path, store } = fixture(t);
  insertAssignment(database);
  const reservation = reserve(store);
  store.completeNotification("channel-1", "guild-1", reservation.reservation.token, 1_020);
  database.close();

  const reopened = new Database(path);
  const reopenedStore = createServiceNotificationStore(reopened);
  assert.deepEqual(reserve(reopenedStore, { now: 1_200 }), {
    status: "cooldown",
    nextAllowedAt: 1_320,
  });
  assert.equal(reopenedStore.listHistory("channel-1").length, 1);
  reopened.close();
});

test("liberação por falha não consome cooldown nem cria histórico", (t) => {
  const { database, store } = fixture(t);
  insertAssignment(database);
  const reservation = reserve(store);

  assert.deepEqual(store.releaseNotification(
    "channel-1", "guild-1", "wrong-token",
  ), { status: "invalid_reservation" });
  assert.deepEqual(store.releaseNotification(
    "channel-1", "guild-1", reservation.reservation.token,
  ), { status: "released" });
  assert.equal(store.listHistory("channel-1").length, 0);
  assert.equal(reserve(store, { now: 1_001 }).status, "reserved");
});

test("token antigo não libera nem completa uma reserva substituta", (t) => {
  const { database, store } = fixture(t);
  insertAssignment(database);
  const oldReservation = reserve(store);
  const replacement = reserve(store, {
    now: 1_000 + SERVICE_NOTIFICATION_RESERVATION_TTL_SECONDS,
  });
  assert.equal(replacement.status, "reserved");
  assert.equal(store.releaseNotification(
    "channel-1", "guild-1", oldReservation.reservation.token,
  ).status, "invalid_reservation");
  assert.equal(store.completeNotification(
    "channel-1", "guild-1", oldReservation.reservation.token, 1_301,
  ).status, "invalid_reservation");
  assert.equal(store.completeNotification(
    "channel-1", "guild-1", replacement.reservation.token, 1_301,
  ).status, "completed");
});

test("reserva expirada não pode ser concluída", (t) => {
  const { database, store } = fixture(t);
  insertAssignment(database);
  const reservation = reserve(store);
  assert.deepEqual(store.completeNotification(
    "channel-1",
    "guild-1",
    reservation.reservation.token,
    reservation.reservation.expiresAt,
  ), { status: "reservation_expired" });
  assert.equal(store.listHistory("channel-1").length, 0);
});

test("reinício recupera reserva órfã somente após o prazo conservador", (t) => {
  const { database, path, store } = fixture(t);
  insertAssignment(database);
  const orphan = reserve(store);
  database.close();

  const reopened = new Database(path);
  const recoveredStore = createServiceNotificationStore(reopened, {
    createToken: () => "recovered-token",
  });
  assert.equal(reserve(recoveredStore, {
    now: orphan.reservation.expiresAt - 1,
  }).status, "reservation_active");
  const recovered = reserve(recoveredStore, { now: orphan.reservation.expiresAt });
  assert.equal(recovered.status, "reserved");
  assert.equal(recovered.reservation.token, "recovered-token");
  reopened.close();
});

test("fechamento e reserva se excluem atomicamente", (t) => {
  const { database, store } = fixture(t);
  insertAssignment(database);
  reserve(store);

  const blocked = beginClosingWithNotificationGuard(
    database, "channel-1", "staff-1", 1_001,
  );
  assert.equal(blocked.changed, false);
  assert.equal(blocked.reason, "active_notification");
  assert.equal(blocked.assignment.isClosing, false);

  store.releaseNotification("channel-1", "guild-1", "token-1");
  const started = beginClosingWithNotificationGuard(
    database, "channel-1", "staff-1", 1_002,
  );
  assert.equal(started.changed, true);
  assert.equal(started.reason, "started");
  assert.deepEqual(reserve(store, { now: 1_003 }), { status: "closing" });
});

test("reserva expirada não bloqueia fechamento", (t) => {
  const { database, store } = fixture(t);
  insertAssignment(database);
  const reservation = reserve(store);
  const closing = beginClosingWithNotificationGuard(
    database, "channel-1", "staff-1", reservation.reservation.expiresAt,
  );
  assert.equal(closing.changed, true);
});

test("atendimentos independentes não compartilham reserva ou cooldown", (t) => {
  const { database, store } = fixture(t);
  insertAssignment(database);
  insertAssignment(database, { channelId: "channel-2" });
  const first = reserve(store);
  store.completeNotification("channel-1", "guild-1", first.reservation.token, 1_010);

  assert.equal(reserve(store, { channelId: "channel-2" }).status, "reserved");
  assert.equal(reserve(store, { channelId: "channel-1", now: 1_011 }).status, "cooldown");
});

test("valida assignment, autor, guild, tipo e autorização persistida", (t) => {
  const { database, store } = fixture(t);
  assert.deepEqual(reserve(store), { status: "assignment_not_found" });

  insertAssignment(database, { requesterUserId: null });
  assert.deepEqual(reserve(store), { status: "missing_requester" });
  database.prepare("UPDATE service_assignments SET requester_user_id = ? WHERE channel_id = ?")
    .run("requester-1", "channel-1");
  assert.deepEqual(reserve(store, { guildId: "guild-other" }), {
    status: "context_mismatch",
  });
  assert.deepEqual(reserve(store, { serviceKind: "proposal" }), {
    status: "context_mismatch",
  });
  assert.deepEqual(reserve(store, { authorization: { kind: "general_staff" } }), {
    status: "unauthorized",
  });
  database.prepare("UPDATE service_assignments SET requester_user_id = ? WHERE channel_id = ?")
    .run("staff-1", "channel-1");
  assert.deepEqual(reserve(store), { status: "self_notification" });
});

test("autorização por área confere o cargo persistido", (t) => {
  const { database, store } = fixture(t);
  insertAssignment(database, { staffUserId: null, roleId: "role-1" });
  assert.equal(reserve(store, {
    authorization: { kind: "assigned_role", roleId: "role-other" },
  }).status, "unauthorized");
  assert.equal(reserve(store, {
    authorization: { kind: "assigned_role", roleId: "role-1" },
  }).status, "reserved");
});

test("mudança de responsável não altera snapshot de uma reserva válida", (t) => {
  const { database, store } = fixture(t);
  insertAssignment(database);
  const reservation = reserve(store);
  database.prepare("UPDATE service_assignments SET assigned_staff_id = ? WHERE channel_id = ?")
    .run("staff-2", "channel-1");

  assert.equal(store.completeNotification(
    "channel-1", "guild-1", reservation.reservation.token, 1_010,
  ).status, "completed");
  assert.deepEqual(store.listHistory("channel-1")[0], {
    id: 1,
    channelId: "channel-1",
    guildId: "guild-1",
    requesterUserId: "requester-1",
    staffUserId: "staff-1",
    sentAt: 1_010,
  });
});

test("histórico permanece após fechamento e remoção do assignment", (t) => {
  const { database, store } = fixture(t);
  insertAssignment(database);
  const reservation = reserve(store);
  store.completeNotification("channel-1", "guild-1", reservation.reservation.token, 1_010);
  beginClosingWithNotificationGuard(database, "channel-1", "staff-1", 1_011);
  database.prepare("DELETE FROM service_assignments WHERE channel_id = ?").run("channel-1");

  assert.equal(store.listHistory("channel-1").length, 1);
});
