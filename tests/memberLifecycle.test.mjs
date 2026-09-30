import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  ComponentType,
  GatewayIntentBits,
  MessageFlags,
  Partials,
} from "discord.js";
import { handleGuildMemberAdd } from "../dist/events/guildMemberAdd.js";
import { handleGuildMemberRemove } from "../dist/events/guildMemberRemove.js";
import { sendMemberLog } from "../dist/services/memberLogService.js";
import {
  buildMemberJoinLogMessage,
  buildMemberLeaveLogMessage,
  formatMemberStayDuration,
} from "../dist/utils/memberLogView.js";
import { assignVisitorRole } from "../dist/utils/visitorRole.js";

const GUILD_ID = "123456789012345678";
const OTHER_GUILD_ID = "223456789012345678";
const USER_ID = "323456789012345678";
const ROLE_ID = "423456789012345678";
const CHANNEL_ID = "523456789012345678";
const NOW = Date.UTC(2026, 8, 25, 18, 30, 0);
const CREATED_AT = Date.UTC(2020, 0, 2, 12, 0, 0);
const AVATAR_URL = `https://cdn.discordapp.com/avatars/${USER_ID}/member.png`;

function createMember({
  guildId = GUILD_ID,
  bot = false,
  system = false,
  hasVisitor = false,
  roleExists = true,
  failRoleAdd = false,
  joinedTimestamp = NOW - 90 * 60_000,
  avatarUrl = AVATAR_URL,
  avatarUnavailable = false,
  avatarThrows = false,
} = {}) {
  const roleIds = new Set(hasVisitor ? [ROLE_ID] : []);
  const roleAddCalls = [];
  const guild = {
    id: guildId,
    roles: { cache: { has: (id) => roleExists && id === ROLE_ID } },
  };
  const user = {
    id: USER_ID,
    username: "ash_player",
    bot,
    system,
    createdTimestamp: CREATED_AT,
  };
  if (!avatarUnavailable) {
    user.displayAvatarURL = () => {
      if (avatarThrows) throw new Error("avatar unavailable");
      return avatarUrl;
    };
  }
  const member = {
    id: USER_ID,
    guild,
    user,
    displayName: "Ash Player",
    joinedTimestamp,
    roles: {
      cache: { has: (id) => roleIds.has(id) },
      async add(id) {
        roleAddCalls.push(id);
        if (failRoleAdd) throw new Error("Missing Permissions");
        roleIds.add(id);
      },
    },
  };
  return { member, guild, roleIds, roleAddCalls };
}

function inspectV2(payload) {
  assert.equal(payload.flags, MessageFlags.IsComponentsV2);
  assert.deepEqual(payload.allowedMentions, { parse: [] });
  assert.equal("content" in payload, false);
  assert.equal("embeds" in payload, false);
  assert.equal(payload.components.length, 1);
  const container = payload.components[0].toJSON();
  assert.equal(container.type, ComponentType.Container);
  const text = [];
  function collectText(component) {
    if (component.type === ComponentType.TextDisplay) text.push(component.content);
    for (const child of component.components ?? []) collectText(child);
  }
  collectText(container);
  return text.join("\n");
}

function thumbnailUrl(payload) {
  const container = payload.components[0].toJSON();
  const section = container.components.find(({ type }) => type === ComponentType.Section);
  return section.accessory.media.url;
}

async function withMemberEnvironment(action) {
  const names = [
    "VISITOR_ROLE_ID",
    "MEMBER_JOIN_LOG_CHANNEL_ID",
    "MEMBER_LEAVE_LOG_CHANNEL_ID",
  ];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  process.env.VISITOR_ROLE_ID = ROLE_ID;
  process.env.MEMBER_JOIN_LOG_CHANNEL_ID = CHANNEL_ID;
  process.env.MEMBER_LEAVE_LOG_CHANNEL_ID = CHANNEL_ID;
  try {
    await action();
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
}

test("entrada atua somente na guild configurada", async () => {
  await withMemberEnvironment(async () => {
    const correct = createMember();
    const other = createMember({ guildId: OTHER_GUILD_ID });
    const calls = [];
    const dependencies = {
      guildId: GUILD_ID,
      now: () => NOW,
      assignRole: async () => calls.push("role"),
      sendLog: async () => calls.push("log"),
    };

    await handleGuildMemberAdd(other.member, dependencies);
    assert.deepEqual(calls, []);
    await handleGuildMemberAdd(correct.member, dependencies);
    assert.deepEqual(calls.sort(), ["log", "role"]);
  });
});

test("humano recebe Visitante e bot ou integração apenas gera log", async () => {
  await withMemberEnvironment(async () => {
    for (const automated of [
      createMember({ bot: true }),
      createMember({ system: true }),
    ]) {
      let roleCalls = 0;
      let logCalls = 0;
      await handleGuildMemberAdd(automated.member, {
        guildId: GUILD_ID,
        assignRole: async () => { roleCalls += 1; },
        sendLog: async () => { logCalls += 1; },
      });
      assert.equal(roleCalls, 0);
      assert.equal(logCalls, 1);
    }

    let humanRoleCalls = 0;
    await handleGuildMemberAdd(createMember().member, {
      guildId: GUILD_ID,
      assignRole: async () => { humanRoleCalls += 1; },
      sendLog: async () => {},
    });
    assert.equal(humanRoleCalls, 1);
  });
});

test("atribuição de Visitante é idempotente e trata configuração, cargo e API", async () => {
  const missingConfig = createMember();
  assert.equal((await assignVisitorRole(missingConfig.member, undefined)).status, "configuration_missing");
  assert.deepEqual(missingConfig.roleAddCalls, []);

  const missingRole = createMember({ roleExists: false });
  assert.equal((await assignVisitorRole(missingRole.member, ROLE_ID)).status, "role_missing");
  assert.deepEqual(missingRole.roleAddCalls, []);

  const existing = createMember({ hasVisitor: true });
  assert.equal((await assignVisitorRole(existing.member, ROLE_ID)).status, "already_present");
  assert.deepEqual(existing.roleAddCalls, []);

  const newMember = createMember();
  assert.equal((await assignVisitorRole(newMember.member, ROLE_ID)).status, "added");
  assert.deepEqual(newMember.roleAddCalls, [ROLE_ID]);

  const inaccessible = createMember({ failRoleAdd: true });
  assert.equal((await assignVisitorRole(inaccessible.member, ROLE_ID)).status, "add_failed");
});

test("falhas de cargo e log são independentes na entrada", async () => {
  await withMemberEnvironment(async () => {
    let logCompleted = false;
    await handleGuildMemberAdd(createMember().member, {
      guildId: GUILD_ID,
      assignRole: async () => { throw new Error("role failure"); },
      sendLog: async () => { logCompleted = true; },
    });
    assert.equal(logCompleted, true);

    let roleCompleted = false;
    await handleGuildMemberAdd(createMember().member, {
      guildId: GUILD_ID,
      assignRole: async () => { roleCompleted = true; },
      sendLog: async () => { throw new Error("log failure"); },
    });
    assert.equal(roleCompleted, true);
  });
});

test("eventos encaminham o avatar personalizado para entrada e saída", async () => {
  await withMemberEnvironment(async () => {
    const context = createMember({ avatarUrl: AVATAR_URL });
    const payloads = [];
    const sendLog = async (_guild, _channelId, payload) => { payloads.push(payload); };

    await handleGuildMemberAdd(context.member, {
      guildId: GUILD_ID,
      assignRole: async () => {},
      sendLog,
    });
    await handleGuildMemberRemove(context.member, {
      guildId: GUILD_ID,
      sendLog,
    });

    assert.equal(payloads.length, 2);
    assert.equal(thumbnailUrl(payloads[0]), AVATAR_URL);
    assert.equal(thumbnailUrl(payloads[1]), AVATAR_URL);
  });
});

test("avatar ausente ou com falha usa fallback sem impedir o log", async () => {
  await withMemberEnvironment(async () => {
    for (const context of [
      createMember({ avatarUnavailable: true }),
      createMember({ avatarThrows: true }),
    ]) {
      const payloads = [];
      await handleGuildMemberAdd(context.member, {
        guildId: GUILD_ID,
        assignRole: async () => {},
        sendLog: async (_guild, _channelId, payload) => { payloads.push(payload); },
      });
      assert.equal(payloads.length, 1);
      assert.match(
        thumbnailUrl(payloads[0]),
        /^https:\/\/cdn\.discordapp\.com\/embed\/avatars\/[0-5]\.png$/,
      );
    }
  });
});

test("view de entrada usa Components V2, avatar, cor verde e não permite ping", () => {
  const avatarUrl = `https://cdn.discordapp.com/avatars/${USER_ID}/avatar.png`;
  const payload = buildMemberJoinLogMessage({
    userId: USER_ID,
    username: "ash_player",
    displayName: "Ash Player",
    avatarUrl,
    createdTimestamp: CREATED_AT,
    occurredAt: NOW,
  });
  const text = inspectV2(payload);
  const container = payload.components[0].toJSON();
  const section = container.components.find(({ type }) => type === ComponentType.Section);
  assert.equal(container.accent_color, 0x57f287);
  assert.equal(section.accessory.type, ComponentType.Thumbnail);
  assert.equal(section.accessory.media.url, avatarUrl);
  assert.match(text, /Membro entrou no servidor/);
  assert.doesNotMatch(text, /Boas-vindas/);
  assert.doesNotMatch(text, /Ashland • Registro de membros/);
  assert.doesNotMatch(text, /Ashland • Member Logs/);
  assert.doesNotMatch(text, new RegExp(`<@${USER_ID}>`));
  assert.match(text, /Ash Player/);
  assert.match(text, /ash\\_player/);
  assert.match(text, new RegExp(USER_ID));
  assert.match(text, new RegExp(`<t:${Math.floor(CREATED_AT / 1_000)}:F>`));
  assert.match(text, new RegExp(`<t:${Math.floor(CREATED_AT / 1_000)}:R>`));
  assert.match(text, new RegExp(`<t:${Math.floor(NOW / 1_000)}:F>`));
  assert.match(text, new RegExp(`<t:${Math.floor(NOW / 1_000)}:R>`));
});

test("views usam avatar padrão seguro e evitam identificação duplicada", () => {
  const payload = buildMemberJoinLogMessage({
    userId: USER_ID,
    username: "same_name",
    displayName: "same_name",
    createdTimestamp: CREATED_AT,
    occurredAt: NOW,
  });
  const container = payload.components[0].toJSON();
  const section = container.components.find(({ type }) => type === ComponentType.Section);
  assert.match(section.accessory.media.url, /^https:\/\/cdn\.discordapp\.com\/embed\/avatars\/[0-5]\.png$/);
  const text = inspectV2(payload);
  assert.doesNotMatch(text, /@same\\_name\s*[·•]\s*@same\\_name/);
  assert.match(text, /\*\*Membro\*\*\n@same\\_name/);
});

function createLogGuild({
  channelInCache = true,
  fetchResult,
  sendable = true,
  permitted = true,
  sendFails = false,
} = {}) {
  const sent = [];
  const fetched = [];
  const channel = {
    isSendable: () => sendable,
    isThread: () => false,
    permissionsFor: () => ({ has: () => permitted }),
    async send(payload) {
      if (sendFails) throw new Error("send failure");
      sent.push(payload);
    },
  };
  const guild = {
    members: { me: { id: "bot" } },
    channels: {
      cache: { get: (id) => channelInCache && id === CHANNEL_ID ? channel : undefined },
      async fetch(id) {
        fetched.push(id);
        return fetchResult === undefined ? channel : fetchResult;
      },
    },
  };
  return { guild, channel, sent, fetched };
}

test("serviço usa canal correto, cache e fallback pela API", async () => {
  const payload = buildMemberJoinLogMessage({
    userId: USER_ID,
    username: "player",
    createdTimestamp: CREATED_AT,
    occurredAt: NOW,
  });
  const cached = createLogGuild();
  assert.equal((await sendMemberLog(cached.guild, CHANNEL_ID, payload, "entrada")).status, "sent");
  assert.deepEqual(cached.fetched, []);
  assert.deepEqual(cached.sent, [payload]);

  const fetched = createLogGuild({ channelInCache: false });
  assert.equal((await sendMemberLog(fetched.guild, CHANNEL_ID, payload, "entrada")).status, "sent");
  assert.deepEqual(fetched.fetched, [CHANNEL_ID]);
});

test("serviço trata configuração, canal, compatibilidade, permissão e envio", async () => {
  const payload = buildMemberLeaveLogMessage({
    userId: USER_ID,
    username: "player",
    joinedTimestamp: NOW - 60_000,
    occurredAt: NOW,
  });
  assert.equal((await sendMemberLog(createLogGuild().guild, undefined, payload, "saída")).status, "configuration_missing");
  assert.equal((await sendMemberLog(createLogGuild({ channelInCache: false, fetchResult: null }).guild, CHANNEL_ID, payload, "saída")).status, "channel_missing");
  assert.equal((await sendMemberLog(createLogGuild({ sendable: false }).guild, CHANNEL_ID, payload, "saída")).status, "channel_not_sendable");
  assert.equal((await sendMemberLog(createLogGuild({ permitted: false }).guild, CHANNEL_ID, payload, "saída")).status, "permission_missing");
  assert.equal((await sendMemberLog(createLogGuild({ sendFails: true }).guild, CHANNEL_ID, payload, "saída")).status, "send_failed");
});

test("saída aceita membro completo e partial, usa canal correto e não altera cargos", async () => {
  await withMemberEnvironment(async () => {
    for (const [joinedTimestamp, avatarUnavailable] of [
      [NOW - 5_000, false],
      [null, true],
    ]) {
      const context = createMember({ joinedTimestamp, avatarUnavailable });
      const calls = [];
      await handleGuildMemberRemove(context.member, {
        guildId: GUILD_ID,
        now: () => NOW,
        sendLog: async (guild, channelId, payload, kind) => {
          calls.push({ guild, channelId, payload, kind });
        },
      });
      assert.equal(calls.length, 1);
      assert.equal(calls[0].channelId, CHANNEL_ID);
      assert.equal(calls[0].kind, "saída");
      assert.deepEqual(context.roleAddCalls, []);
      assert.match(inspectV2(calls[0].payload), /Membro saiu do servidor/);
      if (avatarUnavailable) {
        assert.match(
          thumbnailUrl(calls[0].payload),
          /^https:\/\/cdn\.discordapp\.com\/embed\/avatars\/[0-5]\.png$/,
        );
      }
    }
  });
});

test("saída ignora outra guild e controla falha do log", async () => {
  await withMemberEnvironment(async () => {
    let calls = 0;
    await handleGuildMemberRemove(createMember({ guildId: OTHER_GUILD_ID }).member, {
      guildId: GUILD_ID,
      sendLog: async () => { calls += 1; },
    });
    assert.equal(calls, 0);

    await assert.doesNotReject(handleGuildMemberRemove(createMember().member, {
      guildId: GUILD_ID,
      sendLog: async () => { throw new Error("log failure"); },
    }));
  });
});

test("tempo de permanência cobre menos de um minuto, minutos, horas e dias", () => {
  assert.equal(formatMemberStayDuration(NOW - 59_999, NOW), "Menos de 1 minuto");
  assert.equal(formatMemberStayDuration(NOW - 17 * 60_000, NOW), "17 minutos");
  assert.equal(formatMemberStayDuration(NOW - 61 * 60_000, NOW), "1 hora e 1 minuto");
  assert.equal(formatMemberStayDuration(NOW - 26 * 60 * 60_000, NOW), "1 dia e 2 horas");
});

test("tempo indisponível cobre ausência, valor inválido e ordem impossível", () => {
  assert.equal(formatMemberStayDuration(null, NOW), "Não disponível");
  assert.equal(formatMemberStayDuration(Number.NaN, NOW), "Não disponível");
  assert.equal(formatMemberStayDuration(NOW + 1, NOW), "Não disponível");
  const impossibleView = inspectV2(buildMemberLeaveLogMessage({
    userId: USER_ID,
    username: "player",
    joinedTimestamp: NOW + 1,
    occurredAt: NOW,
  }));
  assert.match(impossibleView, /Entrada no servidor\*\*\nNão disponível/);
});

test("view de saída usa avatar, cor vermelha, timestamps e permanência", () => {
  const joinedTimestamp = NOW - 2 * 24 * 60 * 60_000 - 3 * 60 * 60_000;
  const avatarUrl = `https://cdn.discordapp.com/avatars/${USER_ID}/leave.png`;
  const payload = buildMemberLeaveLogMessage({
    userId: USER_ID,
    username: "ash_player",
    displayName: "Ash Player",
    avatarUrl,
    joinedTimestamp,
    occurredAt: NOW,
  });
  const text = inspectV2(payload);
  const container = payload.components[0].toJSON();
  const section = container.components.find(({ type }) => type === ComponentType.Section);
  assert.equal(container.accent_color, 0xed4245);
  assert.equal(section.accessory.type, ComponentType.Thumbnail);
  assert.equal(section.accessory.media.url, avatarUrl);
  assert.match(text, /Membro saiu do servidor/);
  assert.match(text, /\*\*Membro\*\*/);
  assert.match(text, /Ash Player/);
  assert.match(text, new RegExp(USER_ID));
  assert.match(text, /Aproximadamente 2 dias e 3 horas\./);
  assert.match(text, new RegExp(`<t:${Math.floor(joinedTimestamp / 1_000)}:F>`));
  assert.match(text, new RegExp(`<t:${Math.floor(joinedTimestamp / 1_000)}:R>`));
  assert.match(text, new RegExp(`<t:${Math.floor(NOW / 1_000)}:F>`));
  assert.match(text, new RegExp(`<t:${Math.floor(NOW / 1_000)}:R>`));
  assert.doesNotMatch(text, /Ashland • Registro de membros/);
  assert.doesNotMatch(text, /Ashland • Member Logs/);
});

test("cliente registra intent, partial e os dois eventos sem remover intents existentes", () => {
  const source = readFileSync(join(process.cwd(), "src", "index.ts"), "utf8");
  for (const intent of ["Guilds", "GuildMembers", "GuildMessages", "MessageContent"]) {
    assert.match(source, new RegExp(`GatewayIntentBits\\.${intent}`));
  }
  assert.match(source, /partials:\s*\[Partials\.GuildMember\]/);
  assert.match(source, /Events\.GuildMemberAdd,\s*handleGuildMemberAdd/);
  assert.match(source, /Events\.GuildMemberRemove,\s*handleGuildMemberRemove/);
  assert.equal(GatewayIntentBits.GuildMembers > 0, true);
  assert.equal(Partials.GuildMember >= 0, true);
});
