import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  ChannelType,
  Collection,
  ComponentType,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  PermissionsBitField,
} from "discord.js";
import {
  handleServiceAddPlayerButton,
  handleServiceAddPlayerSelect,
  SERVICE_ADD_PLAYER_BUTTON_IDS,
} from "../dist/handlers/serviceParticipantHandler.js";

const GUILD_ID = "123456789012345678";
const CHANNEL_ID = "223456789012345678";
const STAFF_ID = "323456789012345678";
const TARGET_ID = "423456789012345678";
const DENUNCIA_ROLE = "1542750669520244836";

function assignment(overrides = {}) {
  return {
    channelId: CHANNEL_ID,
    guildId: GUILD_ID,
    serviceKind: "ticket",
    ticketType: "suporte",
    denunciaReportId: null,
    isClosing: false,
    ...overrides,
  };
}

function roles(roleIds = []) {
  return { cache: { has: (roleId) => roleIds.includes(roleId) } };
}

function createButtonHarness(options = {}) {
  const replies = [];
  const stored = options.assignment ?? assignment();
  return {
    replies,
    interaction: {
      customId: options.customId ?? SERVICE_ADD_PLAYER_BUTTON_IDS.ticket,
      channel: { id: CHANNEL_ID, type: ChannelType.GuildText },
      guildId: GUILD_ID,
      member: { roles: roles(options.roleIds) },
      user: { id: STAFF_ID, bot: false },
      inCachedGuild: () => true,
      reply: async (payload) => replies.push(payload),
    },
    dependencies: {
      assignmentStore: { getByChannelId: () => stored },
      canManageTickets: () => options.authorized ?? true,
    },
  };
}

function createSelectHarness(options = {}) {
  const updates = [];
  const replies = [];
  const edits = [];
  const syncCalls = [];
  const overwrites = options.overwrites ?? new Map();
  const selectedUser = options.selectedUser ?? { id: TARGET_ID, bot: false };
  const selectedUsers = new Collection();
  if (options.includeSelectedUser ?? true) selectedUsers.set(selectedUser.id, selectedUser);
  const values = options.values ?? [selectedUser.id];
  const assignments = options.assignments ?? [assignment()];
  let assignmentRead = 0;
  const channel = {
    id: CHANNEL_ID,
    type: ChannelType.GuildText,
    permissionOverwrites: {
      cache: overwrites,
      edit: async (memberId, permissions) => {
        edits.push([memberId, permissions]);
        overwrites.set(memberId, {
          id: memberId,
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

  return {
    updates,
    replies,
    edits,
    syncCalls,
    overwrites,
    interaction: {
      customId: `service_add_player_select:${options.initiatingStaffId ?? STAFF_ID}`,
      values,
      users: selectedUsers,
      channel,
      channelId: CHANNEL_ID,
      guildId: GUILD_ID,
      guild: {
        members: {
          fetch: async (memberId) => ({
            id: memberId,
            displayName: "Membro alvo",
            guild: { id: GUILD_ID },
            user: selectedUser,
          }),
        },
      },
      member: { roles: roles(options.roleIds) },
      user: { id: STAFF_ID, tag: "staff#0001", bot: false },
      client: { user: { id: "523456789012345678" } },
      inCachedGuild: () => true,
      update: async (payload) => updates.push(payload),
      reply: async (payload) => replies.push(payload),
    },
    dependencies: {
      assignmentStore: {
        getByChannelId: () => assignments[Math.min(assignmentRead++, assignments.length - 1)],
      },
      canManageTickets: () => options.authorized ?? true,
      now: () => new Date("2026-10-18T12:00:00.000Z"),
      logger: { info: () => {}, error: () => {} },
      syncAccusedIdentity: async (payload) => {
        syncCalls.push(payload);
        return options.syncResults?.[syncCalls.length - 1] ?? { kind: "synced", status: 201 };
      },
    },
  };
}

test("clique autorizado abre seletor nativo ephemeral limitado a um membro", async () => {
  for (const entry of [
    createButtonHarness(),
    createButtonHarness({
      customId: SERVICE_ADD_PLAYER_BUTTON_IDS.proposal,
      assignment: assignment({ serviceKind: "proposal", ticketType: null }),
    }),
    createButtonHarness({
      assignment: assignment({ ticketType: "denuncia", denunciaReportId: "report-1" }),
      roleIds: [DENUNCIA_ROLE],
    }),
  ]) {
    await handleServiceAddPlayerButton(entry.interaction, entry.dependencies);
    assert.equal(entry.replies[0].flags, MessageFlags.Ephemeral);
    const select = entry.replies[0].components[0].toJSON().components[0];
    assert.equal(select.type, ComponentType.UserSelect);
    assert.equal(select.min_values, 1);
    assert.equal(select.max_values, 1);
  }
});

test("clique bloqueia autorização inadequada, contexto inconsistente e fechamento", async () => {
  for (const entry of [
    createButtonHarness({ authorized: false }),
    createButtonHarness({
      assignment: assignment({ ticketType: "denuncia", denunciaReportId: "report-1" }),
      roleIds: [],
    }),
    createButtonHarness({ assignment: assignment({ guildId: "outra-guild" }) }),
    createButtonHarness({ assignment: assignment({ isClosing: true }) }),
  ]) {
    await handleServiceAddPlayerButton(entry.interaction, entry.dependencies);
    assert.equal(entry.replies.length, 1);
    assert.equal(entry.replies[0].components, undefined);
    assert.equal(entry.replies[0].flags, MessageFlags.Ephemeral);
  }
});

test("confirmação exige exatamente um usuário e revalida estado e autorização", async () => {
  const empty = createSelectHarness({ values: [], includeSelectedUser: false });
  await handleServiceAddPlayerSelect(empty.interaction, empty.dependencies);
  assert.match(empty.updates[0].content, /exatamente um membro/i);

  const closed = createSelectHarness({
    assignments: [assignment(), assignment({ isClosing: true })],
  });
  await handleServiceAddPlayerSelect(closed.interaction, closed.dependencies);
  assert.equal(closed.edits.length, 0);
  assert.match(closed.updates[0].content, /fechamento/i);

  const unauthorized = createSelectHarness({ authorized: false });
  await handleServiceAddPlayerSelect(unauthorized.interaction, unauthorized.dependencies);
  assert.equal(unauthorized.edits.length, 0);
  assert.match(unauthorized.updates[0].content, /permissão/i);
});

test("ticket e proposta concedem somente permissões de participante e são idempotentes", async () => {
  for (const serviceAssignment of [
    assignment(),
    assignment({ serviceKind: "proposal", ticketType: null }),
  ]) {
    const harness = createSelectHarness({ assignments: [serviceAssignment] });
    await handleServiceAddPlayerSelect(harness.interaction, harness.dependencies);
    await handleServiceAddPlayerSelect(harness.interaction, harness.dependencies);
    assert.equal(harness.edits.length, 1);
    assert.deepEqual(harness.edits[0], [TARGET_ID, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
    }]);
  }
});

test("denúncia usa bridge oficial e recupera falha sem duplicar overwrite", async () => {
  const denuncia = assignment({
    ticketType: "denuncia",
    denunciaReportId: "report-1",
  });
  const harness = createSelectHarness({
    assignments: [denuncia],
    roleIds: [DENUNCIA_ROLE],
    syncResults: [
      { kind: "http_error", status: 500 },
      { kind: "already_synced", status: 200 },
    ],
  });

  await handleServiceAddPlayerSelect(harness.interaction, harness.dependencies);
  assert.equal(harness.edits.length, 1);
  assert.equal(harness.syncCalls.length, 1);
  assert.deepEqual(harness.syncCalls[0], {
    reportId: "report-1",
    sourceGuildId: GUILD_ID,
    accusedUserId: TARGET_ID,
    accusedDisplayName: "Membro alvo",
    addedByStaffId: STAFF_ID,
    addedAt: "2026-10-18T12:00:00.000Z",
  });
  assert.match(harness.updates[0].content, /sincronização interna falhou/i);

  await handleServiceAddPlayerSelect(harness.interaction, harness.dependencies);
  assert.equal(harness.edits.length, 1);
  assert.equal(harness.syncCalls.length, 2);
  assert.match(harness.updates[1].content, /identidade interna está sincronizada/i);
});

test("bots, o próprio executor e seletor alheio são rejeitados", async () => {
  const bot = createSelectHarness({ selectedUser: { id: TARGET_ID, bot: true } });
  await handleServiceAddPlayerSelect(bot.interaction, bot.dependencies);
  assert.equal(bot.edits.length, 0);

  const self = createSelectHarness({ selectedUser: { id: STAFF_ID, bot: false } });
  await handleServiceAddPlayerSelect(self.interaction, self.dependencies);
  assert.equal(self.edits.length, 0);

  const foreign = createSelectHarness({ initiatingStaffId: "623456789012345678" });
  await handleServiceAddPlayerSelect(foreign.interaction, foreign.dependencies);
  assert.equal(foreign.edits.length, 0);
  assert.equal(foreign.replies[0].flags, MessageFlags.Ephemeral);
});

test("painéis públicos e views da Allowlist permanecem sem o novo botão", async () => {
  const sources = await Promise.all([
    "../src/utils/allowlistPanelView.ts",
    "../src/utils/allowlistServiceView.ts",
    "../src/utils/allowlistReviewView.ts",
  ].map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  assert.doesNotMatch(sources.join("\n"), /ticket_add_player|proposta_add_player|Adicionar/);
});

test("slash commands antigos não permanecem no registro REST nem no roteamento", async () => {
  const [indexSource, interactionSource] = await Promise.all([
    readFile(new URL("../src/index.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/events/interactionCreate.ts", import.meta.url), "utf8"),
  ]);
  const registrationAndRouting = `${indexSource}\n${interactionSource}`;
  assert.doesNotMatch(registrationAndRouting, /adicionar-player|adicionar-denunciado/);
  assert.doesNotMatch(
    registrationAndRouting,
    /adicionarJogadorCommand|adicionarDenunciadoCommand/,
  );
});
