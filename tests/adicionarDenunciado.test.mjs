import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  ApplicationCommandOptionType,
  ChannelType,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
} from "discord.js";
import {
  adicionarDenunciadoCommand,
  DENUNCIA_PARTICIPANT_MANAGER_ROLE_IDS,
} from "../dist/commands/adicionarDenunciado.js";

const EQUIPE_DENUNCIAS = "1542750669520244836";
const RESPONSAVEL_DENUNCIAS = "1548455499870113882";
const ADMIN = "1520917033393586296";
const GLOBAL = "1548496770152271992";
const GUILD_ID = "guild-1";
const CHANNEL_ID = "channel-denuncia";
const TARGET_ID = "target-1";

function assignment(overrides = {}) {
  return {
    channelId: CHANNEL_ID,
    guildId: GUILD_ID,
    serviceKind: "ticket",
    ticketType: "denuncia",
    denunciaReportId: "report-1",
    assignedRoleId: EQUIPE_DENUNCIAS,
    assignedStaffId: "assigned-staff",
    ...overrides,
  };
}

function memberWithRoles(roleIds) {
  return {
    roles: {
      cache: {
        has: (roleId) => roleIds.includes(roleId),
      },
    },
  };
}

function createHarness(options = {}) {
  const replies = [];
  const edits = [];
  const logs = [];
  const syncCalls = [];
  const existingOverwrites = options.existingOverwrites ?? new Map();
  const channel = {
    id: CHANNEL_ID,
    type: options.channelType ?? ChannelType.GuildText,
    permissionOverwrites: {
      cache: existingOverwrites,
      edit: async (...args) => {
        edits.push(args);
        if (options.failOverwrite) throw new Error("Missing Permissions");
        existingOverwrites.set(args[0], {
          id: args[0],
          type: OverwriteType.Member,
          allow: new PermissionsBitField([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
          ]),
        });
      },
    },
  };
  const targetUser = options.targetUser ?? {
    id: TARGET_ID,
    bot: false,
  };
  const targetMember = options.targetMember ?? {
    id: targetUser.id,
    displayName: options.targetDisplayName ?? "Nome no Servidor",
    guild: { id: options.targetGuildId ?? GUILD_ID },
  };
  const storedAssignment = options.assignment === undefined
    ? assignment()
    : options.assignment;

  return {
    replies,
    edits,
    logs,
    syncCalls,
    existingOverwrites,
    storedAssignment,
    interaction: {
      channel,
      channelId: CHANNEL_ID,
      guildId: GUILD_ID,
      guild: {
        id: GUILD_ID,
        members: {
          fetch: async () => {
            if (options.memberFetchFails) throw new Error("Unknown Member");
            return targetMember;
          },
        },
      },
      member: memberWithRoles(options.executorRoles ?? [EQUIPE_DENUNCIAS]),
      user: { id: "executor-1", tag: "executor#0001" },
      client: { user: { id: "bot-1" } },
      options: {
        getUser: () => targetUser,
      },
      inCachedGuild: () => options.inCachedGuild ?? true,
      reply: async (payload) => replies.push(payload),
    },
    dependencies: {
      assignmentStore: {
        getByChannelId: () => storedAssignment,
      },
      now: () => new Date("2026-09-13T12:00:00.000Z"),
      logger: {
        info: (...args) => logs.push(["info", ...args]),
        error: (...args) => logs.push(["error", ...args]),
      },
      syncAccusedIdentity: async (input) => {
        const callIndex = syncCalls.length;
        syncCalls.push(input);
        const result = options.syncResults?.[callIndex] ?? { kind: "synced", status: 201 };
        if (result instanceof Error) throw result;
        return result;
      },
    },
  };
}

async function execute(harness) {
  await adicionarDenunciadoCommand.execute(
    harness.interaction,
    harness.dependencies,
  );
}

test("slash command possui opcao USER membro obrigatoria e esta registrado", async () => {
  const data = adicionarDenunciadoCommand.data.toJSON();
  assert.equal(data.name, "adicionar-denunciado");
  assert.equal(data.options.length, 1);
  assert.equal(data.options[0].name, "membro");
  assert.equal(
    data.options[0].description,
    "Membro que será adicionado ao ticket de denúncia",
  );
  assert.equal(data.options[0].type, ApplicationCommandOptionType.User);
  assert.equal(data.options[0].required, true);

  const indexSource = await readFile(new URL("../src/index.ts", import.meta.url), "utf8");
  const interactionSource = await readFile(
    new URL("../src/events/interactionCreate.ts", import.meta.url),
    "utf8",
  );
  assert.match(indexSource, /adicionarDenunciadoCommand\.data\.toJSON\(\)/);
  assert.match(
    interactionSource,
    /commands\.set\(adicionarDenunciadoCommand\.data\.name, adicionarDenunciadoCommand\)/,
  );
});

for (const roleId of [EQUIPE_DENUNCIAS, RESPONSAVEL_DENUNCIAS]) {
  test(`cargo ${roleId} consegue adicionar denunciado`, async () => {
    const harness = createHarness({ executorRoles: [roleId] });
    await execute(harness);
    assert.equal(harness.edits.length, 1);
    assert.equal(harness.syncCalls.length, 1);
    assert.match(harness.replies[0].content, /Membro adicionado ao ticket/);
  });
}

test("autorizacao usa somente os dois cargos de denuncias", async () => {
  assert.deepEqual(DENUNCIA_PARTICIPANT_MANAGER_ROLE_IDS, [
    EQUIPE_DENUNCIAS,
    RESPONSAVEL_DENUNCIAS,
  ]);

  for (const roleIds of [[], [ADMIN], [GLOBAL], [ADMIN, GLOBAL]]) {
    const harness = createHarness({ executorRoles: roleIds });
    await execute(harness);
    assert.equal(harness.edits.length, 0);
    assert.equal(harness.syncCalls.length, 0);
    assert.equal(
      harness.replies[0].content,
      "❌ Você não tem permissão para usar este comando.",
    );
  }
});

test("somente assignment persistido de ticket denuncia e aceito", async () => {
  const invalidAssignments = [
    null,
    assignment({ ticketType: "bugs" }),
    assignment({ ticketType: "eventos" }),
    assignment({ serviceKind: "proposal", ticketType: "proposta" }),
    assignment({ guildId: "other-guild" }),
  ];

  for (const invalidAssignment of invalidAssignments) {
    const harness = createHarness({ assignment: invalidAssignment });
    await execute(harness);
    assert.equal(harness.edits.length, 0);
    assert.equal(harness.syncCalls.length, 0);
    assert.equal(
      harness.replies[0].content,
      "❌ Este comando só pode ser usado em tickets de denúncia.",
    );
  }

  const allowlistHarness = createHarness({ assignment: null });
  allowlistHarness.interaction.channel.id = "allowlist-channel";
  await execute(allowlistHarness);
  assert.equal(allowlistHarness.edits.length, 0);
});

test("membro valido recebe somente o overwrite individual necessario", async () => {
  const existingOverwrites = new Map([
    ["existing-role", { id: "existing-role", type: OverwriteType.Role }],
  ]);
  const harness = createHarness({ existingOverwrites });
  const assignmentBefore = structuredClone(harness.storedAssignment);

  await execute(harness);

  assert.equal(harness.edits.length, 1);
  assert.deepEqual(harness.edits[0][0], TARGET_ID);
  assert.deepEqual(harness.edits[0][1], {
    ViewChannel: true,
    SendMessages: true,
    ReadMessageHistory: true,
  });
  assert.equal(existingOverwrites.has("existing-role"), true);
  assert.deepEqual(harness.storedAssignment, assignmentBefore);
  assert.equal(harness.replies[0].flags, MessageFlags.Ephemeral);
});

test("overwrite individual completo nao e reeditado e bridge idempotente e chamada", async () => {
  const existingOverwrites = new Map([
    [
      TARGET_ID,
      {
        id: TARGET_ID,
        type: OverwriteType.Member,
        allow: new PermissionsBitField([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
        ]),
      },
    ],
  ]);
  const harness = createHarness({
    existingOverwrites,
    syncResults: [{ kind: "already_synced", status: 200 }],
  });

  await execute(harness);

  assert.equal(harness.edits.length, 0);
  assert.equal(harness.syncCalls.length, 1);
  assert.match(harness.replies[0].content, /já possuía acesso/i);
  assert.match(harness.replies[0].content, /identidade interna está sincronizada/i);
});

test("acesso por cargo sem overwrite individual ainda cria registro explicito", async () => {
  const harness = createHarness();
  harness.interaction.guild.members.fetch = async () => ({
    id: TARGET_ID,
    guild: { id: GUILD_ID },
    permissions: new PermissionsBitField([PermissionFlagsBits.ViewChannel]),
  });

  await execute(harness);
  assert.equal(harness.edits.length, 1);
});

test("bot e membro indisponivel sao rejeitados", async () => {
  const botHarness = createHarness({
    targetUser: { id: "bot-1", bot: true },
  });
  await execute(botHarness);
  assert.equal(botHarness.edits.length, 0);

  const selfHarness = createHarness({
    targetUser: { id: "executor-1", bot: false },
  });
  await execute(selfHarness);
  assert.equal(selfHarness.edits.length, 0);

  const missingHarness = createHarness({ memberFetchFails: true });
  await execute(missingHarness);
  assert.equal(missingHarness.edits.length, 0);
  assert.match(missingHarness.replies[0].content, /membro válido/);
});

test("erro de overwrite gera resposta controlada e log tecnico", async () => {
  const harness = createHarness({ failOverwrite: true });
  await execute(harness);

  assert.equal(
    harness.replies[0].content,
    "❌ Não foi possível adicionar o membro ao ticket.",
  );
  assert.equal(harness.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(harness.logs[0][0], "error");
  assert.equal(harness.syncCalls.length, 0);
});

test("sincroniza payload com identidade Discord e reportId oficial do assignment", async () => {
  const harness = createHarness({ targetDisplayName: "João da Silva" });
  await execute(harness);

  assert.deepEqual(harness.syncCalls, [{
    reportId: "report-1",
    sourceGuildId: GUILD_ID,
    accusedUserId: TARGET_ID,
    accusedDisplayName: "João da Silva",
    addedByStaffId: "executor-1",
    addedAt: "2026-09-13T12:00:00.000Z",
  }]);
  assert.equal(Number.isNaN(Date.parse(harness.syncCalls[0].addedAt)), false);
});

test("assignment sem reportId mantem acesso e informa sincronizacao incompleta", async () => {
  const harness = createHarness({ assignment: assignment({ denunciaReportId: null }) });
  await execute(harness);

  assert.equal(harness.edits.length, 1);
  assert.equal(harness.syncCalls.length, 0);
  assert.match(harness.replies[0].content, /acesso ao ticket está correto/i);
  assert.match(harness.replies[0].content, /sincronização interna ficou incompleta/i);
  assert.equal(harness.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(harness.logs[0][0], "error");
});

test("falha da bridge nao desfaz acesso e gera feedback controlado", async () => {
  const harness = createHarness({
    syncResults: [{ kind: "http_error", status: 500 }],
  });
  await execute(harness);

  assert.equal(harness.edits.length, 1);
  assert.equal(harness.existingOverwrites.has(TARGET_ID), true);
  assert.equal(harness.syncCalls.length, 1);
  assert.match(harness.replies[0].content, /acesso ao ticket está correto/i);
  assert.match(harness.replies[0].content, /sincronização interna falhou/i);
  assert.equal(harness.replies[0].flags, MessageFlags.Ephemeral);
});

test("segunda tentativa recupera sincronizacao sem reeditar overwrite", async () => {
  const harness = createHarness({
    syncResults: [
      { kind: "http_error", status: 500 },
      { kind: "synced", status: 201 },
    ],
  });

  await execute(harness);
  assert.equal(harness.edits.length, 1);
  assert.equal(harness.syncCalls.length, 1);
  assert.match(harness.replies[0].content, /sincronização interna falhou/i);

  await execute(harness);
  assert.equal(harness.edits.length, 1);
  assert.equal(harness.syncCalls.length, 2);
  assert.match(harness.replies[1].content, /já possuía acesso/i);
  assert.match(harness.replies[1].content, /identidade interna está sincronizada/i);
});

test("erro bruto da bridge nao expoe secret nos logs", async () => {
  const secret = "segredo-que-nao-pode-vazar";
  const harness = createHarness({ syncResults: [new Error(`falha com ${secret}`)] });
  await execute(harness);

  assert.equal(harness.edits.length, 1);
  assert.equal(JSON.stringify(harness.logs).includes(secret), false);
  assert.match(harness.replies[0].content, /sincronização interna falhou/i);
});

test("sucesso gera auditoria estruturada", async () => {
  const harness = createHarness();
  await execute(harness);

  assert.deepEqual(harness.logs[0], [
    "info",
    "[ADICIONAR-DENUNCIADO]",
    {
      channelId: CHANNEL_ID,
      reportId: "report-1",
      targetMemberId: TARGET_ID,
      staffUserId: "executor-1",
      timestamp: "2026-09-13T12:00:00.000Z",
    },
  ]);
});
