import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { handleGuildMemberRemove } from "../dist/events/guildMemberRemove.js";
import { hydrateGuildMemberCache } from "../dist/services/guildMemberCacheHydration.js";

const GUILD_ID = "123456789012345678";

function createGuild({ memberCount = 3, fail = false } = {}) {
  const fetchCalls = [];
  return {
    fetchCalls,
    value: {
      members: {
        async fetch(...args) {
          fetchCalls.push(args);
          if (fail) throw new Error("member fetch failed");
          return { size: memberCount };
        },
      },
    },
  };
}

async function captureConsole(action) {
  const logs = [];
  const errors = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args) => logs.push(args);
  console.error = (...args) => errors.push(args);
  try {
    const result = await action();
    return { result, logs, errors };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

test("hidrata os membros da GUILD_ID usando a guild em cache", async () => {
  const guild = createGuild({ memberCount: 42 });
  const guildFetchCalls = [];
  const client = {
    guilds: {
      cache: { get: (guildId) => guildId === GUILD_ID ? guild.value : undefined },
      async fetch(guildId) {
        guildFetchCalls.push(guildId);
        return guild.value;
      },
    },
  };

  const execution = await captureConsole(() => hydrateGuildMemberCache(client, GUILD_ID));

  assert.deepEqual(execution.result, { status: "hydrated", memberCount: 42 });
  assert.deepEqual(guild.fetchCalls, [[]]);
  assert.deepEqual(guildFetchCalls, []);
  assert.match(execution.logs[0][0], /42 membros carregados/);
  assert.deepEqual(execution.errors, []);
});

test("busca a guild configurada pela API quando ela não está no cache", async () => {
  const guild = createGuild({ memberCount: 7 });
  const guildFetchCalls = [];
  const client = {
    guilds: {
      cache: { get: () => undefined },
      async fetch(guildId) {
        guildFetchCalls.push(guildId);
        return guild.value;
      },
    },
  };

  const execution = await captureConsole(() => hydrateGuildMemberCache(client, GUILD_ID));

  assert.equal(execution.result.status, "hydrated");
  assert.deepEqual(guildFetchCalls, [GUILD_ID]);
  assert.deepEqual(guild.fetchCalls, [[]]);
});

test("falha ao buscar membros é controlada e não impede a continuação", async () => {
  const guild = createGuild({ fail: true });
  const client = {
    guilds: {
      cache: { get: () => guild.value },
      async fetch() { return guild.value; },
    },
  };
  let initializationContinued = false;

  const execution = await captureConsole(async () => {
    const result = await hydrateGuildMemberCache(client, GUILD_ID);
    initializationContinued = true;
    return result;
  });

  assert.equal(execution.result.status, "failed");
  assert.equal(initializationContinued, true);
  assert.equal(execution.logs.length, 0);
  assert.equal(execution.errors.length, 1);
  assert.match(execution.errors[0][0], /bot continuará normalmente/);
});

test("membro completo presente após hidratação fornece joinedTimestamp na saída", async () => {
  const occurredAt = Date.UTC(2026, 8, 25, 18, 30, 0);
  const joinedTimestamp = occurredAt - 65 * 60_000;
  let hydratedMember;
  const guild = {
    id: GUILD_ID,
    members: {
      async fetch() {
        return new Map([[hydratedMember.id, hydratedMember]]);
      },
    },
  };
  hydratedMember = {
    id: "323456789012345678",
    guild,
    user: {
      id: "323456789012345678",
      username: "player",
      displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png",
    },
    displayName: "Player",
    joinedTimestamp,
  };
  const client = {
    guilds: {
      cache: { get: () => guild },
      async fetch() { return guild; },
    },
  };
  const payloads = [];

  await captureConsole(() => hydrateGuildMemberCache(client, GUILD_ID));
  await handleGuildMemberRemove(hydratedMember, {
    guildId: GUILD_ID,
    now: () => occurredAt,
    sendLog: async (_guild, _channelId, payload) => { payloads.push(payload); },
  });

  assert.equal(payloads.length, 1);
  const serialized = JSON.stringify(payloads[0].components[0].toJSON());
  assert.match(serialized, new RegExp(`<t:${Math.floor(joinedTimestamp / 1_000)}:F>`));
  assert.match(serialized, /Aproximadamente 1 hora e 5 minutos/);
  assert.doesNotMatch(serialized, /Não disponível/);
});

test("ClientReady delega hidratação e sincronização para etapas independentes", () => {
  const source = readFileSync(join(process.cwd(), "src", "index.ts"), "utf8");
  const readyStart = source.indexOf("Events.ClientReady");
  const initialization = source.indexOf("await runReadyInitialization({", readyStart);
  const hydration = source.indexOf(
    "hydrateMembers: () => hydrateGuildMemberCache(bot, validGuildId)",
    initialization,
  );
  const commandRegistration = source.indexOf("syncCommands: registerCommands", initialization);

  assert.ok(readyStart >= 0);
  assert.ok(initialization > readyStart);
  assert.ok(hydration > initialization);
  assert.ok(commandRegistration > hydration);
});
