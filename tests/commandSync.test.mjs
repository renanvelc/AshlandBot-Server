import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  guildCommandDefinitionsEqual,
  syncGuildCommands,
} from "../dist/services/guildCommandSync.js";
import { runReadyInitialization } from "../dist/services/readyInitialization.js";

const APPLICATION = "123456789012345678";
const GUILD = "223456789012345678";
const localCommands = [
  { name: "ping", description: "Pong", default_member_permissions: undefined },
  {
    name: "admin",
    description: "Administração",
    default_member_permissions: "8",
    options: [{
      type: 3,
      name: "alvo",
      description: "Alvo",
      required: true,
    }],
  },
];
const silentLogger = { log() {}, error() {} };

function apiCommand(command, id) {
  return {
    id,
    application_id: APPLICATION,
    guild_id: GUILD,
    version: "999",
    type: 1,
    name_localizations: null,
    description_localizations: null,
    dm_permission: true,
    nsfw: false,
    default_member_permissions: null,
    options: [],
    ...structuredClone(command),
  };
}

function restMock(initial = [], failures = {}) {
  const commands = initial.map((command) => structuredClone(command));
  const calls = [];
  return {
    calls,
    commands,
    async get(route) {
      calls.push({ method: "GET", route });
      return commands.map((command) => structuredClone(command));
    },
    async post(route, { body }) {
      calls.push({ method: "POST", route, body });
      if (failures.create === body.name) throw new Error("create failed");
      commands.push(apiCommand(body, `created-${body.name}`));
      return commands.at(-1);
    },
    async patch(route, { body }) {
      calls.push({ method: "PATCH", route, body });
      if (failures.update === body.name) throw new Error("update failed");
      const id = route.split("/").at(-1);
      const index = commands.findIndex((command) => command.id === id);
      commands[index] = apiCommand(body, id);
      return commands[index];
    },
    async delete(route) {
      calls.push({ method: "DELETE", route });
      const id = route.split("/").at(-1);
      const command = commands.find((entry) => entry.id === id);
      if (failures.delete === command?.name) throw new Error("delete failed");
      const index = commands.findIndex((entry) => entry.id === id);
      if (index >= 0) commands.splice(index, 1);
    },
    async put() {
      assert.fail("a sincronização incremental não pode executar PUT");
    },
  };
}

test("primeira sincronização cria todos os comandos sem PUT destrutivo", async () => {
  const rest = restMock();
  const result = await syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);
  assert.equal(result.created, 2);
  assert.deepEqual(rest.calls.map(({ method }) => method), ["GET", "POST", "POST"]);
  assert.equal(rest.calls.every(({ route }) => route.includes(`/guilds/${GUILD}/commands`)), true);
});

test("inicialização não contém limpeza global ou de guild com arrays vazios", () => {
  const source = readFileSync(join(process.cwd(), "src", "index.ts"), "utf8");
  assert.doesNotMatch(source, /Routes\.applicationCommands/);
  assert.doesNotMatch(source, /body:\s*\[\s*\]/);
  assert.doesNotMatch(source, /rest\.put/);
});

test("catálogo já sincronizado não gera escrita e normaliza defaults da API", async () => {
  const rest = restMock(localCommands.map((command, index) => apiCommand(command, `id-${index}`)));
  const result = await syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);
  assert.equal(result.unchanged, 2);
  assert.equal(result.created, 0);
  assert.equal(result.updated, 0);
  assert.deepEqual(rest.calls.map(({ method }) => method), ["GET"]);
});

test("comando local ausente é criado sem tocar nos existentes", async () => {
  const rest = restMock([apiCommand(localCommands[0], "ping-id")]);
  const result = await syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);
  assert.equal(result.created, 1);
  assert.equal(result.unchanged, 1);
  assert.equal(rest.calls.find(({ method }) => method === "POST").body.name, "admin");
});

test("definição alterada atualiza somente o comando correspondente e preserva seu ID", async () => {
  const changed = apiCommand({ ...localCommands[0], description: "Antiga" }, "stable-id");
  const rest = restMock([changed, apiCommand(localCommands[1], "admin-id")]);
  const result = await syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);
  assert.equal(result.updated, 1);
  const patch = rest.calls.find(({ method }) => method === "PATCH");
  assert.match(patch.route, /stable-id$/);
  assert.equal(patch.body.description, "Pong");
});

test("comandos externos e comandos globais permanecem intocados", async () => {
  const external = apiCommand({ name: "externo", description: "Outro módulo" }, "external-id");
  const rest = restMock([
    external,
    ...localCommands.map((command, index) => apiCommand(command, `id-${index}`)),
  ]);
  const result = await syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);
  assert.equal(result.preservedExternal, 1);
  assert.equal(rest.commands.some(({ id }) => id === "external-id"), true);
  assert.equal(rest.calls.some(({ route }) => !route.includes(`/guilds/${GUILD}/`)), false);
  assert.deepEqual(rest.calls.map(({ method }) => method), ["GET"]);
});

test("remove somente os dois comandos aposentados da allowlist", async () => {
  const external = apiCommand({ name: "externo", description: "Outro módulo" }, "external-id");
  const retired = [
    apiCommand({ name: "setupallowlist", description: "Antigo" }, "setupallowlist-id"),
    apiCommand({ name: "send-allowlist", description: "Antigo" }, "send-allowlist-id"),
  ];
  const rest = restMock([
    external,
    ...retired,
    ...localCommands.map((command, index) => apiCommand(command, `id-${index}`)),
  ]);

  const result = await syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);

  assert.equal(result.deleted, 2);
  assert.equal(result.preservedExternal, 1);
  assert.deepEqual(
    rest.calls.filter(({ method }) => method === "DELETE").map(({ route }) => route.split("/").at(-1)),
    ["setupallowlist-id", "send-allowlist-id"],
  );
  assert.equal(rest.commands.some(({ id }) => id === "external-id"), true);
});

test("falha em criação é registrada e não impede outros comandos", async () => {
  const rest = restMock([], { create: "ping" });
  const result = await syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);
  assert.deepEqual(result.failed, [{ name: "ping", operation: "create" }]);
  assert.equal(result.created, 1);
  assert.equal(rest.commands.some(({ name }) => name === "admin"), true);
});

test("falha em atualização preserva comando anterior e continua o catálogo", async () => {
  const rest = restMock([
    apiCommand({ ...localCommands[0], description: "Antiga" }, "ping-id"),
  ], { update: "ping" });
  const result = await syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);
  assert.deepEqual(result.failed, [{ name: "ping", operation: "update" }]);
  assert.equal(result.created, 1);
  assert.equal(rest.commands.find(({ id }) => id === "ping-id").description, "Antiga");
});

test("reexecução é idempotente após a primeira reconciliação", async () => {
  const rest = restMock();
  const first = await syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);
  const writesAfterFirst = rest.calls.filter(({ method }) => method !== "GET").length;
  const second = await syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);
  assert.equal(first.created, 2);
  assert.equal(second.unchanged, 2);
  assert.equal(rest.calls.filter(({ method }) => method !== "GET").length, writesAfterFirst);
});

test("chamadas concorrentes no mesmo processo compartilham uma sincronização", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const rest = restMock();
  const originalGet = rest.get;
  rest.get = async (...args) => {
    await gate;
    return originalGet(...args);
  };
  const first = syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);
  const second = syncGuildCommands(rest, APPLICATION, GUILD, localCommands, silentLogger);
  assert.equal(first, second);
  release();
  await Promise.all([first, second]);
  assert.equal(rest.calls.filter(({ method }) => method === "GET").length, 1);
});

test("comparação canônica detecta diferenças relevantes e ignora metadados", () => {
  const command = localCommands[1];
  assert.equal(guildCommandDefinitionsEqual(command, apiCommand(command, "id")), true);
  assert.equal(guildCommandDefinitionsEqual(command, apiCommand({ ...command, default_member_permissions: "4" }, "id")), false);
  assert.equal(guildCommandDefinitionsEqual(command, apiCommand({ ...command, options: [] }, "id")), false);
});

test("falha na hidratação não impede a sincronização de comandos", async () => {
  const events = [];
  const errors = [];
  await runReadyInitialization({
    hydrateMembers: async () => { events.push("hydrate"); throw new Error("hydrate failed"); },
    syncCommands: async () => { events.push("command-sync"); },
    logger: {
      log() {},
      error(message) { errors.push(message); },
    },
  });
  assert.deepEqual(events, ["hydrate", "command-sync"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /hidratação de membros/);
});
