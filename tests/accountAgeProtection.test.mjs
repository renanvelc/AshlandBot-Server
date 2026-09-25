import assert from "node:assert/strict";
import test from "node:test";
import { ComponentType, MessageFlags } from "discord.js";
import { handleGuildMemberAdd } from "../dist/events/guildMemberAdd.js";
import { handleGuildMemberRemove } from "../dist/events/guildMemberRemove.js";
import {
  DAY_MS,
  enforceMinimumAccountAge,
  evaluateAccountAge,
} from "../dist/services/accountAgeProtection.js";
import { MemberExitSuppression, accountAgeExitSuppressions } from "../dist/utils/memberExitSuppression.js";
import {
  buildAccountAgeDeniedDm,
  buildAccountAgeSecurityLog,
} from "../dist/utils/securityLogView.js";

const GUILD_ID = "123456789012345678";
const USER_ID = "223456789012345678";
const NOW = Date.UTC(2026, 8, 26, 12, 0, 0);
const AVATAR_URL = `https://cdn.discordapp.com/avatars/${USER_ID}/security.png`;

function createMember({
  ageMs = 2 * DAY_MS,
  bot = false,
  system = false,
  dmFails = false,
  kickFails = false,
  avatarUrl = AVATAR_URL,
  createdTimestamp = NOW - ageMs,
} = {}) {
  const order = [];
  const kickReasons = [];
  const member = {
    id: USER_ID,
    guild: { id: GUILD_ID },
    user: {
      id: USER_ID,
      username: "young_player",
      createdTimestamp,
      bot,
      system,
      displayAvatarURL: () => avatarUrl,
    },
    displayName: "Young Player",
    joinedTimestamp: NOW - 1_000,
    async send() {
      order.push("dm");
      if (dmFails) throw new Error("DMs closed");
    },
    async kick(reason) {
      order.push("kick");
      kickReasons.push(reason);
      if (kickFails) throw new Error("Missing Permissions");
    },
  };
  return { member, order, kickReasons };
}

function allText(payload) {
  const values = [];
  function visit(component) {
    if (component.type === ComponentType.TextDisplay) values.push(component.content);
    for (const child of component.components ?? []) visit(child);
  }
  visit(payload.components[0].toJSON());
  return values.join("\n");
}

async function withEnvironment(values, action) {
  const names = ["MIN_ACCOUNT_AGE_DAYS", "SECURITY_LOG_CHANNEL_ID"];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  for (const name of names) {
    const value = values[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    await action();
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
}

test("classificação aceita 8 dias e exatamente 7 dias", () => {
  assert.equal(evaluateAccountAge("7", NOW - 8 * DAY_MS, NOW).status, "accepted");
  assert.equal(evaluateAccountAge("7", NOW - 7 * DAY_MS, NOW).status, "accepted");
});

test("classificação bloqueia 6 dias e 23h59 e conta muito recente", () => {
  assert.equal(
    evaluateAccountAge("7", NOW - (7 * DAY_MS - 60_000), NOW).status,
    "blocked",
  );
  assert.equal(evaluateAccountAge("7", NOW - 5_000, NOW).status, "blocked");
});

test("zero é válido e desativa efetivamente a restrição", () => {
  const decision = evaluateAccountAge("0", NOW, NOW);
  assert.equal(decision.status, "accepted");
  assert.equal(decision.minimumAgeMs, 0);
});

test("limite zero preserva log normal e Visitante até para conta recém-criada", async () => {
  await withEnvironment({ MIN_ACCOUNT_AGE_DAYS: "0" }, async () => {
    const context = createMember({ ageMs: 0 });
    const calls = [];
    await handleGuildMemberAdd(context.member, {
      guildId: GUILD_ID,
      now: () => NOW,
      sendLog: async () => { calls.push("log"); },
      assignRole: async () => { calls.push("visitor"); },
    });
    assert.deepEqual(calls.sort(), ["log", "visitor"]);
    assert.deepEqual(context.order, []);
  });
});

test("configuração ausente, vazia, inválida ou negativa ativa fail-safe", () => {
  for (const value of [undefined, "", "   "]) {
    assert.deepEqual(evaluateAccountAge(value, NOW - DAY_MS, NOW), {
      status: "fail_safe",
      reason: "configuration_missing",
    });
  }
  for (const value of ["abc", "-1", "Infinity", "NaN"]) {
    assert.deepEqual(evaluateAccountAge(value, NOW - DAY_MS, NOW), {
      status: "fail_safe",
      reason: "configuration_invalid",
    });
  }
});

test("timestamp ausente, inválido ou futuro ativa fail-safe", () => {
  for (const timestamp of [undefined, null, Number.NaN, -1, NOW + 1]) {
    assert.deepEqual(evaluateAccountAge("7", timestamp, NOW), {
      status: "fail_safe",
      reason: "timestamp_invalid",
    });
  }
});

test("timestamp ausente ou inválido no evento preserva entrada e nunca kicka", async () => {
  await withEnvironment({ MIN_ACCOUNT_AGE_DAYS: "7" }, async () => {
    for (const timestamp of [null, Number.NaN, NOW + 1]) {
      const context = createMember({ createdTimestamp: timestamp });
      const calls = [];
      await handleGuildMemberAdd(context.member, {
        guildId: GUILD_ID,
        now: () => NOW,
        sendLog: async () => { calls.push("log"); },
        assignRole: async () => { calls.push("visitor"); },
      });
      assert.deepEqual(calls.sort(), ["log", "visitor"]);
      assert.deepEqual(context.order, []);
    }

    const missing = createMember();
    delete missing.member.user.createdTimestamp;
    const calls = [];
    await handleGuildMemberAdd(missing.member, {
      guildId: GUILD_ID,
      now: () => NOW,
      sendLog: async () => { calls.push("log"); },
      assignRole: async () => { calls.push("visitor"); },
    });
    assert.deepEqual(calls.sort(), ["log", "visitor"]);
    assert.deepEqual(missing.order, []);
  });
});

test("conta aceita mantém log normal e atribuição independente de Visitante", async () => {
  await withEnvironment({ MIN_ACCOUNT_AGE_DAYS: "7" }, async () => {
    const context = createMember({ ageMs: 8 * DAY_MS });
    const calls = [];
    await handleGuildMemberAdd(context.member, {
      guildId: GUILD_ID,
      now: () => NOW,
      sendLog: async () => { calls.push("log"); },
      assignRole: async () => { calls.push("visitor"); },
    });
    assert.deepEqual(calls.sort(), ["log", "visitor"]);
    assert.deepEqual(context.order, []);
  });
});

test("bots e system ignoram a proteção e preservam o log normal", async () => {
  await withEnvironment({ MIN_ACCOUNT_AGE_DAYS: "7" }, async () => {
    for (const automated of [
      createMember({ ageMs: 1_000, bot: true }),
      createMember({ ageMs: 1_000, system: true }),
    ]) {
      let normalLogs = 0;
      let visitorCalls = 0;
      await handleGuildMemberAdd(automated.member, {
        guildId: GUILD_ID,
        now: () => NOW,
        sendLog: async () => { normalLogs += 1; },
        assignRole: async () => { visitorCalls += 1; },
      });
      assert.equal(normalLogs, 1);
      assert.equal(visitorCalls, 0);
      assert.deepEqual(automated.order, []);
    }
  });
});

test("fail-safe preserva o fluxo normal e nunca kicka", async () => {
  for (const value of [undefined, "", "invalid", "-1"]) {
    await withEnvironment({ MIN_ACCOUNT_AGE_DAYS: value }, async () => {
      const context = createMember({ ageMs: 1_000 });
      const calls = [];
      await handleGuildMemberAdd(context.member, {
        guildId: GUILD_ID,
        now: () => NOW,
        sendLog: async () => { calls.push("log"); },
        assignRole: async () => { calls.push("visitor"); },
      });
      assert.deepEqual(calls.sort(), ["log", "visitor"]);
      assert.deepEqual(context.order, []);
    });
  }
});

test("conta bloqueada não recebe Visitante nem gera log verde", async () => {
  await withEnvironment({ MIN_ACCOUNT_AGE_DAYS: "7" }, async () => {
    const context = createMember();
    let normalLogs = 0;
    let visitorCalls = 0;
    await handleGuildMemberAdd(context.member, {
      guildId: GUILD_ID,
      now: () => NOW,
      sendLog: async () => { normalLogs += 1; },
      assignRole: async () => { visitorCalls += 1; },
    });
    assert.equal(normalLogs, 0);
    assert.equal(visitorCalls, 0);
    assert.deepEqual(context.order, ["dm", "kick"]);
    accountAgeExitSuppressions.clear(GUILD_ID, USER_ID);
  });
});

test("DM é tentada antes do kick e log contém os dois sucessos", async () => {
  const context = createMember();
  const decision = evaluateAccountAge("7", context.member.user.createdTimestamp, NOW);
  assert.equal(decision.status, "blocked");
  let securityText = "";
  const result = await enforceMinimumAccountAge(context.member, decision, {
    markExitSuppression: () => context.order.push("mark"),
    clearExitSuppression: () => context.order.push("clear"),
    sendSecurityLog: async (_member, payload) => {
      context.order.push("log");
      securityText = allText(payload);
      return { status: "sent" };
    },
  });

  assert.deepEqual(context.order, ["dm", "mark", "kick", "log"]);
  assert.equal(result.dmDelivered, true);
  assert.equal(result.kickSucceeded, true);
  assert.match(securityText, /\*\*DM\*\*\nEntregue/);
  assert.match(securityText, /Membro removido do servidor/);
  assert.match(context.kickReasons[0], /Conta abaixo da idade mínima configurada \(7 dias\)/);
});

test("falha da DM não impede kick e é informada no log", async () => {
  const context = createMember({ dmFails: true });
  const decision = evaluateAccountAge("7", context.member.user.createdTimestamp, NOW);
  let securityText = "";
  const result = await enforceMinimumAccountAge(context.member, decision, {
    markExitSuppression: () => {},
    clearExitSuppression: () => {},
    sendSecurityLog: async (_member, payload) => {
      context.order.push("log");
      securityText = allText(payload);
      return { status: "sent" };
    },
  });
  assert.deepEqual(context.order, ["dm", "kick", "log"]);
  assert.equal(result.dmDelivered, false);
  assert.equal(result.kickSucceeded, true);
  assert.match(securityText, /Não entregue/);
  assert.match(securityText, /Membro removido do servidor/);
});

test("falha do kick limpa supressão e solicita intervenção da Staff", async () => {
  const context = createMember({ kickFails: true });
  const decision = evaluateAccountAge("7", context.member.user.createdTimestamp, NOW);
  const suppressionCalls = [];
  let securityText = "";
  const result = await enforceMinimumAccountAge(context.member, decision, {
    markExitSuppression: () => suppressionCalls.push("mark"),
    clearExitSuppression: () => suppressionCalls.push("clear"),
    sendSecurityLog: async (_member, payload) => {
      securityText = allText(payload);
      return { status: "sent" };
    },
  });
  assert.equal(result.kickSucceeded, false);
  assert.deepEqual(suppressionCalls, ["mark", "clear"]);
  assert.match(securityText, /Falha ao remover — intervenção da Staff necessária/);
});

test("falha do log de segurança ocorre depois do kick e não quebra a proteção", async () => {
  const context = createMember();
  const decision = evaluateAccountAge("7", context.member.user.createdTimestamp, NOW);
  const result = await enforceMinimumAccountAge(context.member, decision, {
    markExitSuppression: () => {},
    clearExitSuppression: () => {},
    sendSecurityLog: async () => {
      context.order.push("log");
      throw new Error("log failed");
    },
  });
  assert.deepEqual(context.order, ["dm", "kick", "log"]);
  assert.equal(result.kickSucceeded, true);
  assert.equal(result.securityLogStatus, "unexpected_failure");
});

test("saída do filtro é suprimida uma vez e saída normal continua", async () => {
  const context = createMember();
  accountAgeExitSuppressions.mark(GUILD_ID, USER_ID);
  let leaveLogs = 0;
  const dependencies = {
    guildId: GUILD_ID,
    now: () => NOW,
    sendLog: async () => { leaveLogs += 1; },
  };
  await handleGuildMemberRemove(context.member, dependencies);
  assert.equal(leaveLogs, 0);
  await handleGuildMemberRemove(context.member, dependencies);
  assert.equal(leaveLogs, 1);
});

test("supressão possui TTL, consumo único e limite de tamanho", () => {
  let now = 1_000;
  const suppression = new MemberExitSuppression(100, 2, () => now);
  suppression.mark(GUILD_ID, "1");
  suppression.mark(GUILD_ID, "2");
  suppression.mark(GUILD_ID, "3");
  assert.equal(suppression.size, 2);
  assert.equal(suppression.consume(GUILD_ID, "1"), false);
  assert.equal(suppression.consume(GUILD_ID, "2"), true);
  assert.equal(suppression.consume(GUILD_ID, "2"), false);
  now += 101;
  assert.equal(suppression.consume(GUILD_ID, "3"), false);
  assert.equal(suppression.size, 0);
});

test("DM e log de segurança são Components V2 sem ping e com avatar/fallback", () => {
  const dm = buildAccountAgeDeniedDm({
    userId: USER_ID,
    createdTimestamp: NOW - 2 * DAY_MS,
    accountAgeMs: 2 * DAY_MS,
    minimumAgeDays: 7,
  });
  assert.equal(dm.flags, MessageFlags.IsComponentsV2);
  assert.deepEqual(dm.allowedMentions, { parse: [] });
  assert.match(allText(dm), /pelo menos \*\*7 dias\*\*/);

  for (const avatarUrl of [AVATAR_URL, undefined]) {
    const log = buildAccountAgeSecurityLog({
      userId: USER_ID,
      username: "young_player",
      avatarUrl,
      createdTimestamp: NOW - 2 * DAY_MS,
      accountAgeMs: 2 * DAY_MS,
      minimumAgeDays: 7,
      dmDelivered: true,
      kickSucceeded: true,
    });
    assert.equal(log.flags, MessageFlags.IsComponentsV2);
    assert.deepEqual(log.allowedMentions, { parse: [] });
    const container = log.components[0].toJSON();
    const section = container.components.find(({ type }) => type === ComponentType.Section);
    if (avatarUrl) assert.equal(section.accessory.media.url, avatarUrl);
    else assert.match(section.accessory.media.url, /\/embed\/avatars\/[0-5]\.png$/);
  }
});
