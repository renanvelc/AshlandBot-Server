import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  applyAllowlistApprovalRoles,
  cleanupAllowlistInProgressRole,
  ensureAllowlistInProgressRole,
  removeAllowlistInProgressRole,
  tryEnsureAllowlistInProgressRole,
} from "../dist/utils/allowlistRoles.js";

const IN_PROGRESS_ROLE_ID = "1520918158888800338";
const INTERVIEW_ROLE_ID = "1541284705838563328";

function createMember(initialRoleIds = [], options = {}) {
  const roleIds = new Set(initialRoleIds);
  const events = [];

  return {
    events,
    roleIds,
    member: {
      roles: {
        cache: {
          has: (roleId) => roleIds.has(roleId),
        },
        add: async (roleId) => {
          events.push(`add:${roleId}`);
          if (options.failAddRoleId === roleId) {
            throw new Error("add failed");
          }
          roleIds.add(roleId);
        },
        remove: async (roleId) => {
          events.push(`remove:${roleId}`);
          if (options.failRemoveRoleId === roleId) {
            throw new Error("remove failed");
          }
          roleIds.delete(roleId);
        },
      },
    },
  };
}

test("inicio adiciona o cargo de Allowlist em andamento", async () => {
  const context = createMember();

  const result = await ensureAllowlistInProgressRole(
    context.member,
    IN_PROGRESS_ROLE_ID,
  );

  assert.equal(result, "added");
  assert.deepEqual(context.events, [`add:${IN_PROGRESS_ROLE_ID}`]);
  assert.equal(context.roleIds.has(IN_PROGRESS_ROLE_ID), true);
});

test("inicio e idempotente quando o usuario ja possui o cargo", async () => {
  const context = createMember([IN_PROGRESS_ROLE_ID]);

  const result = await ensureAllowlistInProgressRole(
    context.member,
    IN_PROGRESS_ROLE_ID,
  );

  assert.equal(result, "already_present");
  assert.deepEqual(context.events, []);
});

test("falha ao adicionar andamento e retornada sem derrubar o processo", async () => {
  const context = createMember([], { failAddRoleId: IN_PROGRESS_ROLE_ID });

  const result = await tryEnsureAllowlistInProgressRole(
    context.member,
    IN_PROGRESS_ROLE_ID,
  );

  assert.equal(result.status, "add_failed");
  assert.equal(context.roleIds.has(IN_PROGRESS_ROLE_ID), false);
});

test("aprovacao adiciona entrevista antes de remover andamento", async () => {
  const context = createMember([IN_PROGRESS_ROLE_ID]);

  const result = await applyAllowlistApprovalRoles(
    context.member,
    INTERVIEW_ROLE_ID,
    IN_PROGRESS_ROLE_ID,
  );

  assert.deepEqual(context.events, [
    `add:${INTERVIEW_ROLE_ID}`,
    `remove:${IN_PROGRESS_ROLE_ID}`,
  ]);
  assert.equal(result.interviewRole, "added");
  assert.equal(result.inProgressRole, "removed");
});

test("falha ao adicionar entrevista preserva o cargo de andamento", async () => {
  const context = createMember([IN_PROGRESS_ROLE_ID], {
    failAddRoleId: INTERVIEW_ROLE_ID,
  });

  await assert.rejects(
    applyAllowlistApprovalRoles(
      context.member,
      INTERVIEW_ROLE_ID,
      IN_PROGRESS_ROLE_ID,
    ),
    /add failed/,
  );

  assert.deepEqual(context.events, [`add:${INTERVIEW_ROLE_ID}`]);
  assert.equal(context.roleIds.has(IN_PROGRESS_ROLE_ID), true);
});

test("falha ao remover andamento preserva o cargo de entrevista", async () => {
  const context = createMember([IN_PROGRESS_ROLE_ID], {
    failRemoveRoleId: IN_PROGRESS_ROLE_ID,
  });

  const result = await applyAllowlistApprovalRoles(
    context.member,
    INTERVIEW_ROLE_ID,
    IN_PROGRESS_ROLE_ID,
  );

  assert.equal(result.inProgressRole, "remove_failed");
  assert.equal(context.roleIds.has(INTERVIEW_ROLE_ID), true);
  assert.equal(context.roleIds.has(IN_PROGRESS_ROLE_ID), true);
});

test("entrevista preexistente e retry de aprovacao sao idempotentes", async () => {
  const context = createMember([INTERVIEW_ROLE_ID, IN_PROGRESS_ROLE_ID]);

  await applyAllowlistApprovalRoles(
    context.member,
    INTERVIEW_ROLE_ID,
    IN_PROGRESS_ROLE_ID,
  );
  await applyAllowlistApprovalRoles(
    context.member,
    INTERVIEW_ROLE_ID,
    IN_PROGRESS_ROLE_ID,
  );

  assert.deepEqual(context.events, [`remove:${IN_PROGRESS_ROLE_ID}`]);
  assert.equal(context.roleIds.has(INTERVIEW_ROLE_ID), true);
  assert.equal(context.roleIds.has(IN_PROGRESS_ROLE_ID), false);
});

test("remocao de andamento e idempotente", async () => {
  const context = createMember([IN_PROGRESS_ROLE_ID]);

  assert.equal(
    (await removeAllowlistInProgressRole(context.member, IN_PROGRESS_ROLE_ID)).status,
    "removed",
  );
  assert.equal(
    (await removeAllowlistInProgressRole(context.member, IN_PROGRESS_ROLE_ID)).status,
    "not_present",
  );
  assert.deepEqual(context.events, [`remove:${IN_PROGRESS_ROLE_ID}`]);
});

test("falha ao remover andamento e controlada sem desfazer o estado funcional", async () => {
  const context = createMember([IN_PROGRESS_ROLE_ID], {
    failRemoveRoleId: IN_PROGRESS_ROLE_ID,
  });

  const result = await removeAllowlistInProgressRole(
    context.member,
    IN_PROGRESS_ROLE_ID,
  );

  assert.equal(result.status, "remove_failed");
  assert.equal(context.roleIds.has(IN_PROGRESS_ROLE_ID), true);
});

test("limpeza tolera candidato fora da guild", async () => {
  const result = await cleanupAllowlistInProgressRole(
    {
      members: {
        fetch: async () => {
          throw new Error("Unknown Member");
        },
      },
    },
    "candidate-outside-guild",
    IN_PROGRESS_ROLE_ID,
  );

  assert.equal(result.status, "member_unavailable");
});

test("handler tenta o cargo somente depois de criar e persistir a Allowlist", async () => {
  const source = await readFile(
    new URL("../src/handlers/allowlistHandler.ts", import.meta.url),
    "utf8",
  );
  const createChannelIndex = source.indexOf("interaction.guild.channels.create({");
  const persistIndex = source.indexOf("allowlistStore.create({", createChannelIndex);
  const fetchMemberIndex = source.indexOf(
    "interaction.guild.members.fetch(member.id)",
    persistIndex,
  );
  const roleIndex = source.indexOf(
    "tryEnsureAllowlistInProgressRole(",
    persistIndex,
  );

  assert.ok(createChannelIndex >= 0);
  assert.ok(persistIndex > createChannelIndex);
  assert.ok(fetchMemberIndex > persistIndex);
  assert.ok(roleIndex > fetchMemberIndex);
});

test("reprovacao persiste antes da limpeza e nunca adiciona entrevista", async () => {
  const allowlistSource = await readFile(
    new URL("../src/handlers/allowlistHandler.ts", import.meta.url),
    "utf8",
  );
  const rejectionStart = allowlistSource.indexOf(
    "async function handleAllowlistRejection",
  );
  const rejectionEnd = allowlistSource.indexOf(
    "async function updateAllowlistReviewMessage",
    rejectionStart,
  );
  const rejectionSource = allowlistSource.slice(rejectionStart, rejectionEnd);

  const persistenceIndex = rejectionSource.indexOf(
    'allowlistStore.markReviewed(ticketChannelId, "rejected")',
  );
  const cleanupIndex = rejectionSource.indexOf(
    "cleanupAllowlistInProgressRole(",
    persistenceIndex,
  );

  assert.ok(persistenceIndex >= 0);
  assert.ok(cleanupIndex > persistenceIndex);
  assert.doesNotMatch(rejectionSource, /applyAllowlistApprovalRoles|roles\.add/);
});

test("tickets, propostas e denuncias nao usam a transicao de cargos da Allowlist", async () => {
  for (const relativePath of [
    "../src/handlers/ticketHandler.ts",
    "../src/handlers/propostaHandler.ts",
  ]) {
    const source = await readFile(new URL(relativePath, import.meta.url), "utf8");
    assert.doesNotMatch(
      source,
      /applyAllowlistApprovalRoles|cleanupAllowlistInProgressRole|tryEnsureAllowlistInProgressRole/,
    );
  }
});
