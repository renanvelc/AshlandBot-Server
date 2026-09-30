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
import { adicionarJogadorCommand } from "../dist/commands/adicionarJogador.js";

const GUILD_ID = "guild-1";
const CHANNEL_ID = "service-channel";
const TARGET_ID = "target-1";

function assignment(overrides = {}) {
  return {
    channelId: CHANNEL_ID,
    guildId: GUILD_ID,
    serviceKind: "ticket",
    ticketType: "suporte",
    ...overrides,
  };
}

function createHarness(options = {}) {
  const replies = [];
  const edits = [];
  const logs = [];
  const overwrites = options.overwrites ?? new Map();
  const channel = {
    id: CHANNEL_ID,
    type: ChannelType.GuildText,
    permissionOverwrites: {
      cache: overwrites,
      edit: async (...args) => {
        edits.push(args);
        if (options.failOverwrite) throw new Error("Missing Permissions");
        overwrites.set(args[0], {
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
  const targetUser = options.targetUser ?? { id: TARGET_ID, bot: false };
  return {
    replies,
    edits,
    logs,
    interaction: {
      channel,
      guildId: GUILD_ID,
      guild: {
        members: {
          fetch: async () => options.targetMember ?? {
            id: targetUser.id,
            guild: { id: GUILD_ID },
          },
        },
      },
      member: { roles: { cache: { has: () => false } } },
      user: { id: options.executorId ?? "staff-1", tag: "staff#0001" },
      client: { user: { id: "bot-1" } },
      options: { getUser: () => targetUser },
      inCachedGuild: () => true,
      reply: async (payload) => replies.push(payload),
    },
    dependencies: {
      assignmentStore: {
        getByChannelId: () =>
          options.assignment === undefined ? assignment() : options.assignment,
      },
      canManageTickets: () => options.authorized ?? true,
      logger: {
        info: (...args) => logs.push(["info", ...args]),
        error: (...args) => logs.push(["error", ...args]),
      },
      now: () => new Date("2026-09-30T12:00:00.000Z"),
    },
  };
}

test("novo comando usa usuario obrigatório e está registrado", async () => {
  const data = adicionarJogadorCommand.data.toJSON();
  assert.equal(data.name, "adicionar-player");
  assert.equal(data.options[0].type, ApplicationCommandOptionType.User);
  assert.equal(data.options[0].required, true);

  const [indexSource, interactionSource] = await Promise.all([
    readFile(new URL("../src/index.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/events/interactionCreate.ts", import.meta.url), "utf8"),
  ]);
  assert.match(indexSource, /adicionarJogadorCommand\.data\.toJSON\(\)/);
  assert.match(interactionSource, /commands\.set\(adicionarJogadorCommand\.data\.name, adicionarJogadorCommand\)/);
});

test("adiciona participante em ticket e proposta sem alterar outros overwrites", async () => {
  for (const serviceAssignment of [assignment(), assignment({ serviceKind: "proposal", ticketType: null })]) {
    const overwrites = new Map([["existing-role", { id: "existing-role", type: OverwriteType.Role }]]);
    const harness = createHarness({ assignment: serviceAssignment, overwrites });
    await adicionarJogadorCommand.execute(harness.interaction, harness.dependencies);
    assert.equal(harness.edits.length, 1);
    assert.equal(overwrites.has("existing-role"), true);
    assert.deepEqual(harness.edits[0][1], {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
    });
    assert.equal(harness.replies[0].flags, MessageFlags.Ephemeral);
    assert.equal(harness.logs[0][0], "info");
  }
});

test("rejeita fluxos não registrados, falta de permissão, bots e o próprio executor", async () => {
  for (const options of [
    { assignment: null },
    { assignment: assignment({ ticketType: "denuncia" }) },
    { authorized: false },
    { targetUser: { id: "bot-1", bot: true } },
    { executorId: TARGET_ID },
  ]) {
    const harness = createHarness(options);
    await adicionarJogadorCommand.execute(harness.interaction, harness.dependencies);
    assert.equal(harness.edits.length, 0);
    assert.equal(harness.replies[0].flags, MessageFlags.Ephemeral);
  }
});

test("não duplica overwrite explícito e trata falha do Discord", async () => {
  const overwrites = new Map([[TARGET_ID, {
    id: TARGET_ID,
    type: OverwriteType.Member,
    allow: new PermissionsBitField([
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
    ]),
  }]]);
  const existing = createHarness({ overwrites });
  await adicionarJogadorCommand.execute(existing.interaction, existing.dependencies);
  assert.equal(existing.edits.length, 0);
  assert.match(existing.replies[0].content, /já possuía acesso/i);

  const failing = createHarness({ failOverwrite: true });
  await adicionarJogadorCommand.execute(failing.interaction, failing.dependencies);
  assert.match(failing.replies[0].content, /Não foi possível/i);
  assert.equal(failing.logs[0][0], "error");
});
