import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import Database from "better-sqlite3";
import test from "node:test";
import {
  DEVELOPMENT_REQUIRED_DISCORD_RESOURCES,
  parseAppEnvironment,
  resolveDiscordRuntimeIdentity,
  resolveSqliteDatabasePath,
} from "../dist/config/runtimeEnvironment.js";

const DISCORD_ID = "123456789012345678";

function developmentEnvironment(overrides = {}) {
  const environment = {
    APP_ENV: "development",
    SQLITE_DB_PATH: "./data/nexore-dev.sqlite",
    NEXORE_RESOURCES_CONFIRMED: "true",
    NEXORE_DISCORD_TOKEN: "nexore-secret-token",
    NEXORE_CLIENT_ID: DISCORD_ID,
    NEXORE_GUILD_ID: "223456789012345678",
    NEXORE_DENUNCIAS_BRIDGE_SECRET: "nexore-bridge-secret",
  };
  for (const key of DEVELOPMENT_REQUIRED_DISCORD_RESOURCES) {
    if (key.endsWith("_JSON")) environment[key] = "{}";
    else if (key.endsWith("_HOST")) environment[key] = "127.0.0.1";
    else if (key.endsWith("_PORT")) environment[key] = "3843";
    else if (key.endsWith("_URL")) environment[key] = "http://127.0.0.1:3842";
    else environment[key] = DISCORD_ID;
  }
  return { ...environment, ...overrides };
}

function importAllStores(databasePath) {
  const modules = [
    "dist/data/ticketRanking.js",
    "dist/data/suggestionStore.js",
    "dist/data/serviceAssignmentStore.js",
    "dist/data/denunciaEvidenceStore.js",
  ].map((path) => pathToFileURL(resolve(path)).href);
  const script = modules.map((url) => `await import(${JSON.stringify(url)});`).join("\n");
  execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      APP_ENV: "development",
      SQLITE_DB_PATH: databasePath,
      PRODUCTION_SQLITE_DB_PATH: join(process.cwd(), "data", "ashlandbot.sqlite"),
      ASHLAND_SKIP_ENV_FILE: "true",
    },
    stdio: "pipe",
  });
}

test("resolve o SQLite de development explicitamente para o Nexore", () => {
  const cwd = resolve("isolated-root");
  assert.equal(
    resolveSqliteDatabasePath(developmentEnvironment(), cwd),
    resolve(cwd, "data", "nexore-dev.sqlite"),
  );
});

test("production preserva o caminho atual e aceita caminho explícito", () => {
  const cwd = resolve("production-root");
  assert.equal(
    resolveSqliteDatabasePath({ APP_ENV: "production" }, cwd),
    resolve(cwd, "data", "ashlandbot.sqlite"),
  );
  assert.equal(
    resolveSqliteDatabasePath({ APP_ENV: "production", SQLITE_DB_PATH: "./state/custom.sqlite" }, cwd),
    resolve(cwd, "state", "custom.sqlite"),
  );
});

test("PM2 mantém dist/index.js e declara production e o banco histórico", () => {
  const require = createRequire(import.meta.url);
  delete require.cache[require.resolve("../ecosystem.config.cjs")];
  const ecosystem = require("../ecosystem.config.cjs");
  assert.equal(ecosystem.apps[0].script, "./dist/index.js");
  assert.equal(ecosystem.apps[0].cwd, resolve("."));
  assert.equal(ecosystem.apps[0].env.APP_ENV, "production");
  assert.equal(ecosystem.apps[0].env.SQLITE_DB_PATH, "./data/ashlandbot.sqlite");
});

test("scripts selecionam o ambiente antes de carregar o entrypoint ESM", () => {
  const developmentRunner = readFileSync(resolve("scripts/run-development.mjs"), "utf8");
  assert.match(developmentRunner, /APP_ENV:\s*"development"/);
  assert.match(developmentRunner, /APP_ENV_FILE:\s*process\.env\.APP_ENV_FILE\s*\|\|\s*"\.env\.development"/);
  assert.match(developmentRunner, /\["--import",\s*"tsx",\s*"src\/index\.ts"\]/);

  const productionRunner = readFileSync(resolve("scripts/run-production.mjs"), "utf8");
  assert.match(productionRunner, /APP_ENV:\s*"production"/);
  assert.match(productionRunner, /APP_ENV_FILE:\s*process\.env\.APP_ENV_FILE\s*\|\|\s*"\.env"/);
  assert.match(productionRunner, /\["dist\/index\.js"\]/);
});

test("atualização da VPS relê o ecosystem ao reiniciar o processo existente", () => {
  const updateScript = readFileSync(resolve("scripts/update.ps1"), "utf8");
  assert.match(
    updateScript,
    /@\("startOrRestart",\s*\$ecosystemConfig,\s*"--only",\s*"AshlandBot",\s*"--update-env"\)/,
  );
  assert.match(updateScript, /@\("start",\s*\$ecosystemConfig\)/);
});

test("development nunca usa credenciais de production como fallback", () => {
  assert.throws(
    () => resolveDiscordRuntimeIdentity(developmentEnvironment({ NEXORE_DISCORD_TOKEN: "" })),
    /NEXORE_DISCORD_TOKEN é obrigatório/,
  );
  const sharedSecret = "must-not-leak";
  assert.throws(
    () => resolveDiscordRuntimeIdentity(developmentEnvironment({
      NEXORE_DISCORD_TOKEN: sharedSecret,
      DISCORD_TOKEN: sharedSecret,
    })),
    (error) => !error.message.includes(sharedSecret) && /token do Nexore/.test(error.message),
  );
});

test("development bloqueia o mesmo caminho configurado para production", () => {
  const cwd = resolve("shared-root");
  assert.throws(
    () => resolveSqliteDatabasePath({
      APP_ENV: "development",
      SQLITE_DB_PATH: "./persistent/main.sqlite",
      PRODUCTION_SQLITE_DB_PATH: "./persistent/main.sqlite",
    }, cwd),
    /não pode utilizar o banco SQLite de production/,
  );
});

test("configuração ausente ou inválida falha sem valores implícitos", () => {
  assert.throws(() => parseAppEnvironment({}), /APP_ENV/);
  assert.throws(() => parseAppEnvironment({ APP_ENV: "staging" }), /development.*production/);
  assert.throws(
    () => resolveSqliteDatabasePath({ APP_ENV: "development" }),
    /SQLITE_DB_PATH é obrigatório/,
  );
  assert.throws(
    () => resolveDiscordRuntimeIdentity(developmentEnvironment({ NEXORE_RESOURCES_CONFIRMED: "false" })),
    /NEXORE_RESOURCES_CONFIRMED=true/,
  );
});

test("banco de development nasce vazio com todas as migrações atuais", () => {
  const directory = mkdtempSync(join(tmpdir(), "ashlandbot-dev-db-"));
  const databasePath = join(directory, "nexore-dev.sqlite");
  try {
    importAllStores(databasePath);
    const database = new Database(databasePath, { readonly: true });
    try {
      const tables = new Set(database.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      ).all().map(({ name }) => name));
      for (const table of [
        "ticket_closures",
        "suggestions",
        "service_assignments",
        "denuncia_reports",
        "denuncia_evidence",
        "denuncia_evidence_sync_outbox",
      ]) assert.equal(tables.has(table), true, `tabela ausente: ${table}`);
      assert.equal(database.prepare("SELECT COUNT(*) AS count FROM service_assignments").get().count, 0);
      assert.equal(database.pragma("integrity_check", { simple: true }), "ok");
    } finally {
      database.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("migrações preservam conteúdo preexistente em banco isolado", () => {
  const directory = mkdtempSync(join(tmpdir(), "ashlandbot-preserve-db-"));
  const databasePath = join(directory, "existing.sqlite");
  try {
    const before = new Database(databasePath);
    before.exec("CREATE TABLE sentinel (value TEXT NOT NULL); INSERT INTO sentinel VALUES ('preserved');");
    before.close();
    importAllStores(databasePath);
    const after = new Database(databasePath, { readonly: true });
    try {
      assert.equal(after.prepare("SELECT value FROM sentinel").get().value, "preserved");
      assert.equal(after.pragma("integrity_check", { simple: true }), "ok");
    } finally {
      after.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("migrações compartilhadas permanecem compatíveis e idempotentes", () => {
  const directory = mkdtempSync(join(tmpdir(), "ashlandbot-idempotent-db-"));
  const databasePath = join(directory, "idempotent.sqlite");
  try {
    importAllStores(databasePath);
    importAllStores(databasePath);
    const database = new Database(databasePath, { readonly: true });
    try {
      const tables = new Set(database.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      ).all().map(({ name }) => name));
      assert.equal(tables.has("service_notification_state"), true);
      assert.equal(tables.has("service_notification_history"), true);
      assert.equal(database.pragma("integrity_check", { simple: true }), "ok");
    } finally {
      database.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test("mensagens de configuração nunca incluem tokens ou segredos", () => {
  const token = "super-secret-production-token";
  let captured;
  try {
    resolveDiscordRuntimeIdentity(developmentEnvironment({
      NEXORE_DISCORD_TOKEN: token,
      DISCORD_TOKEN: token,
    }));
  } catch (error) {
    captured = String(error.message);
  }
  assert.ok(captured);
  assert.equal(captured.includes(token), false);
  const source = readFileSync(resolve("src/config/runtimeEnvironment.ts"), "utf8");
  assert.doesNotMatch(source, /console\.(?:log|error|warn)\([^\n]*(?:token|secret)/i);
});

test("novas categorias são obrigatórias no Nexore sem herdar IDs de produção", () => {
  for (const key of [
    "FRATERNIDADE_TICKET_CATEGORY_ID",
    "UNIVERSIDADE_TICKET_CATEGORY_ID",
    "PARCERIAS_TICKET_CATEGORY_ID",
  ]) {
    assert.equal(DEVELOPMENT_REQUIRED_DISCORD_RESOURCES.includes(key), true);
    assert.throws(
      () => resolveDiscordRuntimeIdentity(developmentEnvironment({ [key]: "" })),
      new RegExp(key),
    );
  }

  const developmentExample = readFileSync(resolve(".env.development.example"), "utf8");
  assert.doesNotMatch(developmentExample, /1563696528206336071|1563696617419440238|1565173075849248818/);
});
