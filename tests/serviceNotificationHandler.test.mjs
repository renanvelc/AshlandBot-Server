import assert from "node:assert/strict";
import test from "node:test";
import { ChannelType, ComponentType, MessageFlags } from "discord.js";
import { handleServiceNotificationButton } from "../dist/handlers/serviceNotificationHandler.js";

function assignment(overrides = {}) {
  return {
    channelId: "channel-1",
    guildId: "guild-1",
    serviceKind: "ticket",
    ticketType: "suporte",
    denunciaReportId: null,
    denunciaReportStatus: null,
    requesterUserId: "requester-1",
    originalChannelName: "suporte-player",
    mainMessageId: "message-1",
    assignedStaffId: "staff-1",
    assignedRoleId: null,
    assignedRoleOverwriteCreated: false,
    isClosing: false,
    createdAt: "2026-01-01",
    updatedAt: "2026-01-01",
    ...overrides,
  };
}

function harness(options = {}) {
  const calls = {
    replies: [],
    deferred: [],
    edits: [],
    reserve: [],
    complete: [],
    release: [],
    fetched: [],
    sent: [],
    logs: [],
  };
  const roleIds = new Set(options.roleIds ?? []);
  const interaction = {
    inCachedGuild: () => options.cachedGuild ?? true,
    channel: options.channel ?? { type: ChannelType.GuildText },
    channelId: "channel-1",
    guildId: "guild-1",
    message: { id: "message-1" },
    user: { id: options.staffUserId ?? "staff-1", bot: options.bot ?? false },
    member: {
      id: options.staffUserId ?? "staff-1",
      displayName: options.displayName ?? "Staff Ashland",
      roles: { cache: { has: (roleId) => roleIds.has(roleId) } },
    },
    client: { users: { fetch: async () => { throw new Error("default fetch not expected"); } } },
    async reply(payload) { calls.replies.push(payload); },
    async deferReply(payload) { calls.deferred.push(payload); },
    async editReply(payload) { calls.edits.push(payload); },
  };
  const currentAssignment = options.assignment ?? assignment();
  const notificationStore = {
    reserveNotification(input) {
      calls.reserve.push(input);
      return options.reserveResult ?? {
        status: "reserved",
        reservation: {
          channelId: input.channelId,
          guildId: input.guildId,
          requesterUserId: currentAssignment.requesterUserId,
          staffUserId: input.staffUserId,
          token: "super-secret-token",
          reservedAt: input.now,
          expiresAt: input.now + 300,
        },
      };
    },
    completeNotification(...args) {
      calls.complete.push(args);
      if (options.completeError) throw options.completeError;
      return options.completeResult ?? {
        status: "completed",
        sentAt: 1_001,
        nextAllowedAt: 1_301,
        historyId: 1,
      };
    },
    releaseNotification(...args) {
      calls.release.push(args);
      if (options.releaseError) throw options.releaseError;
      return options.releaseResult ?? { status: "released" };
    },
  };
  const dependencies = {
    assignmentStore: { getByChannelId: () => currentAssignment },
    notificationStore,
    canManage: () => options.canManage ?? true,
    now: () => 1_000,
    async fetchRequester(_interaction, requesterUserId) {
      calls.fetched.push(requesterUserId);
      if (options.fetchError) throw options.fetchError;
      if (options.recipientUnavailable) return null;
      return {
        async send(payload) {
          calls.sent.push(payload);
          if (options.sendError) throw options.sendError;
        },
      };
    },
    logger: {
      error(message, metadata) { calls.logs.push({ message, metadata }); },
    },
  };
  return { calls, dependencies, interaction };
}

async function run(setup, serviceKind = "ticket") {
  await handleServiceNotificationButton(setup.interaction, serviceKind, setup.dependencies);
  return setup.calls;
}

test("responsável autorizado envia uma única DM e completa a reserva", async () => {
  const setup = harness({ displayName: "Staff Ashland" });
  const calls = await run(setup);

  assert.deepEqual(calls.deferred, [{ flags: MessageFlags.Ephemeral }]);
  assert.equal(calls.replies.length, 0);
  assert.equal(calls.reserve.length, 1);
  assert.deepEqual(calls.reserve[0].authorization, { kind: "assigned_staff" });
  assert.deepEqual(calls.fetched, ["requester-1"]);
  assert.equal(calls.sent.length, 1);
  assert.equal(calls.complete.length, 1);
  assert.equal(calls.release.length, 0);
  assert.match(calls.edits.at(-1).content, /sucesso/);
  assert.deepEqual(calls.edits.at(-1).allowedMentions, { parse: [] });
});

test("canManageTickets e regra do responsável são exigidos separadamente", async () => {
  const noStaff = harness({ canManage: false });
  await run(noStaff);
  assert.equal(noStaff.calls.reserve.length, 0);
  assert.match(noStaff.calls.edits.at(-1).content, /Staff/);

  const otherResponsible = harness({
    assignment: assignment({ assignedStaffId: "staff-2" }),
  });
  await run(otherResponsible);
  assert.equal(otherResponsible.calls.reserve.length, 0);
  assert.match(otherResponsible.calls.edits.at(-1).content, /não possui autorização/);
});

test("atendimento encaminhado exige cargo da área e repassa autorização ao store", async () => {
  const denied = harness({
    assignment: assignment({ assignedStaffId: null, assignedRoleId: "role-1" }),
  });
  await run(denied);
  assert.equal(denied.calls.reserve.length, 0);

  const allowed = harness({
    roleIds: ["role-1"],
    assignment: assignment({ assignedStaffId: null, assignedRoleId: "role-1" }),
  });
  await run(allowed);
  assert.deepEqual(allowed.calls.reserve[0].authorization, {
    kind: "assigned_role",
    roleId: "role-1",
  });
  assert.equal(allowed.calls.sent.length, 1);
});

test("atendimento sem responsável ou área aceita funcionário geral autorizado", async () => {
  const setup = harness({
    assignment: assignment({ assignedStaffId: null, assignedRoleId: null }),
  });
  await run(setup);
  assert.deepEqual(setup.calls.reserve[0].authorization, { kind: "general_staff" });
});

test("ticket Ilegal é reconhecido e pode enviar a DM pelo fluxo comum", async () => {
  const setup = harness({
    assignment: assignment({ ticketType: "ilegal" }),
  });

  await run(setup);

  assert.equal(setup.calls.reserve.length, 1);
  assert.equal(setup.calls.sent.length, 1);
  const text = setup.calls.sent[0].components[0].toJSON().components
    .filter(({ type }) => type === ComponentType.TextDisplay)
    .map(({ content }) => content)
    .join("\n");
  assert.match(text, /Atendimento:\*\* Ilegal/);
});

test("rejeita autor ausente, auto-notificação e tipo não contemplado antes da reserva", async () => {
  for (const [setup, expected] of [
    [harness({ assignment: assignment({ requesterUserId: null }) }), /autor original/],
    [harness({ assignment: assignment({ requesterUserId: "staff-1" }) }), /si mesmo/],
    [harness({ assignment: assignment({ ticketType: "unsupported" }) }), /tipo de atendimento/],
  ]) {
    await run(setup);
    assert.equal(setup.calls.reserve.length, 0);
    assert.match(setup.calls.edits.at(-1).content, expected);
  }
});

test("rejeita guild, serviceKind e mensagem principal divergentes", async () => {
  for (const [setup, serviceKind] of [
    [harness({ assignment: assignment({ guildId: "guild-other" }) }), "ticket"],
    [harness({ assignment: assignment({ mainMessageId: "message-other" }) }), "ticket"],
    [harness(), "proposal"],
  ]) {
    await run(setup, serviceKind);
    assert.equal(setup.calls.reserve.length, 0);
    assert.match(setup.calls.edits.at(-1).content, /registro persistente válido/);
  }
});

test("traduz cooldown, reserva concorrente e fechamento sem enviar DM", async () => {
  const cases = [
    [{ status: "cooldown", nextAllowedAt: 1_300 }, /<t:1300:R>/],
    [{ status: "reservation_active", reservationExpiresAt: 1_300 }, /já está em andamento/],
    [{ status: "closing" }, /processo de fechamento/],
  ];
  for (const [reserveResult, expected] of cases) {
    const setup = harness({ reserveResult });
    await run(setup);
    assert.equal(setup.calls.sent.length, 0);
    assert.match(setup.calls.edits.at(-1).content, expected);
  }
});

test("DM bloqueada pelo erro 50007 libera a reserva e não consome cooldown", async () => {
  const setup = harness({ sendError: { code: 50007, message: "sensitive payload" } });
  await run(setup);
  assert.equal(setup.calls.sent.length, 1);
  assert.equal(setup.calls.release.length, 1);
  assert.equal(setup.calls.complete.length, 0);
  assert.match(setup.calls.edits.at(-1).content, /não aceita mensagens privadas/);
  assert.doesNotMatch(JSON.stringify(setup.calls.logs), /super-secret-token|sensitive payload/);
});

test("erro temporário de DM ou busca inacessível libera sem retry automático", async () => {
  const temporary = harness({ sendError: Object.assign(new Error("network secret"), { code: "ETIMEDOUT" }) });
  await run(temporary);
  assert.equal(temporary.calls.sent.length, 1);
  assert.equal(temporary.calls.release.length, 1);
  assert.match(temporary.calls.edits.at(-1).content, /Tente novamente/);

  const unavailable = harness({ fetchError: { code: 10013, message: "Unknown User" } });
  await run(unavailable);
  assert.equal(unavailable.calls.sent.length, 0);
  assert.equal(unavailable.calls.release.length, 1);
  assert.match(unavailable.calls.edits.at(-1).content, /não está disponível/);

  const missing = harness({ recipientUnavailable: true });
  await run(missing);
  assert.equal(missing.calls.sent.length, 0);
  assert.equal(missing.calls.release.length, 1);
  assert.match(missing.calls.edits.at(-1).content, /não está disponível/);
});

test("falha após DM aceita não libera, não reenvia e informa confirmação interna", async () => {
  for (const options of [
    { completeResult: { status: "invalid_reservation" } },
    { completeResult: { status: "reservation_expired" } },
    { completeError: new Error("database secret") },
  ]) {
    const setup = harness(options);
    await run(setup);
    assert.equal(setup.calls.sent.length, 1);
    assert.equal(setup.calls.complete.length, 1);
    assert.equal(setup.calls.release.length, 0);
    assert.match(setup.calls.edits.at(-1).content, /foi enviada.*confirmação interna/);
    assert.doesNotMatch(
      JSON.stringify(setup.calls.logs),
      /super-secret-token|database secret|Staff Ashland/,
    );
  }
});

test("contexto inválido e bot recebem somente resposta ephemeral", async () => {
  const invalid = harness({ cachedGuild: false, channel: null });
  await run(invalid);
  assert.equal(invalid.calls.deferred.length, 0);
  assert.equal(invalid.calls.replies[0].flags, MessageFlags.Ephemeral);

  const bot = harness({ bot: true });
  await run(bot);
  assert.equal(bot.calls.deferred.length, 0);
  assert.equal(bot.calls.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(bot.calls.reserve.length, 0);
});
