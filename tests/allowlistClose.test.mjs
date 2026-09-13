import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ChannelType } from "discord.js";
import { confirmCloseAllowlist } from "../dist/handlers/closeTicket.js";
import { canManageTickets } from "../dist/utils/staff.js";

const ALLOWLIST_ROLES = [
  "1548454998067646494",
  "1548456214378061914",
  "1478758261300789491",
];

function memberWithRoles(roleIds, hasManageChannels = false) {
  return {
    roles: {
      cache: {
        has: (roleId) => roleIds.includes(roleId),
      },
    },
    permissions: {
      has: () => hasManageChannels,
    },
  };
}

function createInteraction(member, channel) {
  const replies = [];
  return {
    replies,
    value: {
      channel,
      channelId: channel.id,
      guildId: "guild-1",
      guild: { members: { fetch: async () => undefined } },
      member,
      user: { id: "staff-1" },
      inCachedGuild: () => true,
      deferUpdate: async () => undefined,
      editReply: async (payload) => {
        replies.push(payload);
      },
      reply: async (payload) => {
        replies.push(payload);
      },
    },
  };
}

test("confirmacao revalida o cargo e rejeita ADMIN/ManageChannels sem cargo de Allowlist", async () => {
  const previousViewRoles = process.env.ALLOWLIST_VIEW_ROLE_IDS;
  const previousAdminRoles = process.env.ADMIN_ROLE_IDS;
  process.env.ALLOWLIST_VIEW_ROLE_IDS = ALLOWLIST_ROLES.join(",");
  process.env.ADMIN_ROLE_IDS = "1520917033393586296";

  try {
    const channel = { id: "allowlist-unauthorized", type: ChannelType.GuildText };
    const interaction = createInteraction(
      memberWithRoles([process.env.ADMIN_ROLE_IDS], true),
      channel,
    );

    await confirmCloseAllowlist(interaction.value, {
      getApplication: () => {
        throw new Error("nao deve consultar a Allowlist sem autorizacao");
      },
    });

    assert.equal(interaction.replies.length, 1);
    assert.match(interaction.replies[0].content, /equipe autorizada da Allowlist/i);
    assert.deepEqual(interaction.replies[0].components, []);
  } finally {
    if (previousViewRoles === undefined) delete process.env.ALLOWLIST_VIEW_ROLE_IDS;
    else process.env.ALLOWLIST_VIEW_ROLE_IDS = previousViewRoles;
    if (previousAdminRoles === undefined) delete process.env.ADMIN_ROLE_IDS;
    else process.env.ADMIN_ROLE_IDS = previousAdminRoles;
  }
});

test("fechamento autorizado preserva transcript, exclusao e marcacao como fechado", async () => {
  const previousViewRoles = process.env.ALLOWLIST_VIEW_ROLE_IDS;
  process.env.ALLOWLIST_VIEW_ROLE_IDS = ALLOWLIST_ROLES.join(",");
  const events = [];

  try {
    const channel = {
      id: "allowlist-authorized",
      type: ChannelType.GuildText,
      delete: async () => {
        events.push("delete");
      },
    };
    const interaction = createInteraction(
      memberWithRoles([ALLOWLIST_ROLES[1]]),
      channel,
    );

    await confirmCloseAllowlist(interaction.value, {
      getApplication: () => ({
        guildId: "guild-1",
        status: "under_review",
        userId: "candidate-1",
      }),
      generateTranscript: async () => {
        events.push("transcript");
      },
      cleanupInProgressRole: async (_guild, userId) => {
        events.push(`cleanup:${userId}`);
        return { status: "removed" };
      },
      waitBeforeDelete: async () => undefined,
      markClosed: () => {
        events.push("markClosed");
      },
    });

    assert.deepEqual(events, [
      "transcript",
      "cleanup:candidate-1",
      "delete",
      "markClosed",
    ]);
    assert.match(interaction.replies[0].content, /Fechando Allowlist/i);
    assert.deepEqual(interaction.replies[0].components, []);
  } finally {
    if (previousViewRoles === undefined) delete process.env.ALLOWLIST_VIEW_ROLE_IDS;
    else process.env.ALLOWLIST_VIEW_ROLE_IDS = previousViewRoles;
  }
});

test("primeiro clique apenas solicita confirmacao e nao remove cargo", async () => {
  const source = await readFile(
    new URL("../src/handlers/closeTicket.ts", import.meta.url),
    "utf8",
  );
  const requestStart = source.indexOf("export async function requestCloseAllowlist");
  const confirmationStart = source.indexOf(
    "export async function confirmCloseAllowlist",
    requestStart,
  );
  const requestSource = source.slice(requestStart, confirmationStart);

  assert.match(requestSource, /allowlist_close_confirm/);
  assert.doesNotMatch(
    requestSource,
    /cleanupAllowlistInProgressRole|removeAllowlistInProgressRole|roles\.remove/,
  );
});

test("falha ou ausencia do membro nao impede transcript, delete e persistencia", async () => {
  const previousViewRoles = process.env.ALLOWLIST_VIEW_ROLE_IDS;
  process.env.ALLOWLIST_VIEW_ROLE_IDS = ALLOWLIST_ROLES.join(",");

  try {
    for (const cleanupResult of [
      { status: "not_present" },
      { status: "remove_failed", error: new Error("Missing Permissions") },
      { status: "member_unavailable", error: new Error("Unknown Member") },
    ]) {
      const events = [];
      const channel = {
        id: `allowlist-${cleanupResult.status}`,
        type: ChannelType.GuildText,
        delete: async () => events.push("delete"),
      };
      const interaction = createInteraction(
        memberWithRoles([ALLOWLIST_ROLES[0]]),
        channel,
      );

      await confirmCloseAllowlist(interaction.value, {
        getApplication: () => ({
          guildId: "guild-1",
          status: "under_review",
          userId: "persisted-candidate",
        }),
        generateTranscript: async () => events.push("transcript"),
        cleanupInProgressRole: async (_guild, userId) => {
          events.push(`cleanup:${userId}`);
          return cleanupResult;
        },
        waitBeforeDelete: async () => undefined,
        markClosed: () => events.push("markClosed"),
      });

      assert.deepEqual(events, [
        "transcript",
        "cleanup:persisted-candidate",
        "delete",
        "markClosed",
      ]);
    }
  } finally {
    if (previousViewRoles === undefined) delete process.env.ALLOWLIST_VIEW_ROLE_IDS;
    else process.env.ALLOWLIST_VIEW_ROLE_IDS = previousViewRoles;
  }
});

test("double-click de confirmacao continua protegido", async () => {
  const previousViewRoles = process.env.ALLOWLIST_VIEW_ROLE_IDS;
  process.env.ALLOWLIST_VIEW_ROLE_IDS = ALLOWLIST_ROLES.join(",");
  let releaseTranscript;
  let reportTranscriptStarted;
  const transcriptGate = new Promise((resolve) => {
    releaseTranscript = resolve;
  });
  const transcriptStarted = new Promise((resolve) => {
    reportTranscriptStarted = resolve;
  });
  const events = [];

  try {
    const channel = {
      id: "allowlist-double-click",
      type: ChannelType.GuildText,
      delete: async () => events.push("delete"),
    };
    const first = createInteraction(memberWithRoles([ALLOWLIST_ROLES[2]]), channel);
    const second = createInteraction(memberWithRoles([ALLOWLIST_ROLES[2]]), channel);
    const dependencies = {
      getApplication: () => ({
        guildId: "guild-1",
        status: "under_review",
        userId: "candidate-double-click",
      }),
      generateTranscript: async () => {
        reportTranscriptStarted();
        await transcriptGate;
      },
      cleanupInProgressRole: async () => ({ status: "removed" }),
      waitBeforeDelete: async () => undefined,
      markClosed: () => events.push("markClosed"),
    };

    const firstClose = confirmCloseAllowlist(first.value, dependencies);
    await transcriptStarted;
    await confirmCloseAllowlist(second.value, dependencies);

    assert.match(second.replies[0].content, /sendo fechada/i);
    releaseTranscript();
    await firstClose;
    assert.deepEqual(events, ["delete", "markClosed"]);
  } finally {
    if (previousViewRoles === undefined) delete process.env.ALLOWLIST_VIEW_ROLE_IDS;
    else process.env.ALLOWLIST_VIEW_ROLE_IDS = previousViewRoles;
  }
});

test("regra generica de tickets permanece separada da Allowlist", () => {
  const previousAdminRoles = process.env.ADMIN_ROLE_IDS;
  process.env.ADMIN_ROLE_IDS = "1520917033393586296";

  try {
    assert.equal(canManageTickets(memberWithRoles(ALLOWLIST_ROLES)), false);
    assert.equal(
      canManageTickets(memberWithRoles([process.env.ADMIN_ROLE_IDS])),
      true,
    );
  } finally {
    if (previousAdminRoles === undefined) delete process.env.ADMIN_ROLE_IDS;
    else process.env.ADMIN_ROLE_IDS = previousAdminRoles;
  }
});
