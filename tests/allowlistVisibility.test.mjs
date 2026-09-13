import assert from "node:assert/strict";
import test from "node:test";
import { PermissionFlagsBits } from "discord.js";
import {
  buildAllowlistPermissionOverwrites,
  canCloseAllowlist,
  getConfiguredAllowlistViewRoleIds,
  parseAllowlistViewRoleIds,
} from "../dist/utils/allowlistVisibility.js";

const ALLOWLIST_ROLES = [
  "1548454998067646494",
  "1548456214378061914",
  "1478758261300789491",
];

function memberWithRoles(roleIds) {
  return {
    roles: {
      cache: {
        has: (roleId) => roleIds.includes(roleId),
      },
    },
  };
}

test("configuração da allowlist ignora cargos gerais de staff e tickets", () => {
  const roleIds = getConfiguredAllowlistViewRoleIds({
    ALLOWLIST_VIEW_ROLE_IDS: ALLOWLIST_ROLES.join(","),
    ADMIN_ROLE_IDS: "1520917033393586296,1520917500000000000",
    GLOBAL_TICKET_ROLE_IDS: "1548496770152271992,1478758261300789491",
  });

  assert.deepEqual(roleIds, ALLOWLIST_ROLES);
  for (const unrelatedRoleId of [
    "1520917033393586296",
    "1520917500000000000",
    "1520917600000000000",
    "1520917936888352828",
    "1548496770152271992",
  ]) {
    assert.equal(roleIds.includes(unrelatedRoleId), false);
  }
});

test("parser remove IDs inválidos e deduplica IDs válidos", () => {
  assert.deepEqual(
    parseAllowlistViewRoleIds(
      `invalido,${ALLOWLIST_ROLES[0]},123,${ALLOWLIST_ROLES[1]},${ALLOWLIST_ROLES[0]},${ALLOWLIST_ROLES[2]}`,
    ),
    ALLOWLIST_ROLES,
  );
});

test("overwrites permitem somente os três cargos, autor e bot e bloqueiam everyone", () => {
  const overwrites = buildAllowlistPermissionOverwrites({
    everyoneRoleId: "everyone",
    botUserId: "bot",
    authorId: "author",
    viewRoleIds: [...ALLOWLIST_ROLES, ALLOWLIST_ROLES[0], "id-invalido"],
  });

  assert.deepEqual(overwrites.map(({ id }) => id), [
    "everyone",
    "bot",
    "author",
    ...ALLOWLIST_ROLES,
  ]);
  assert.deepEqual(overwrites[0], {
    id: "everyone",
    deny: [PermissionFlagsBits.ViewChannel],
  });

  const bot = overwrites[1];
  assert.equal(bot.allow.includes(PermissionFlagsBits.ViewChannel), true);
  assert.equal(bot.allow.includes(PermissionFlagsBits.SendMessages), true);
  assert.equal(bot.allow.includes(PermissionFlagsBits.ReadMessageHistory), true);
  assert.equal(bot.allow.includes(PermissionFlagsBits.ManageChannels), true);

  for (const overwrite of overwrites.slice(2)) {
    assert.equal(overwrite.allow.includes(PermissionFlagsBits.ViewChannel), true);
    assert.equal(overwrite.allow.includes(PermissionFlagsBits.SendMessages), true);
    assert.equal(overwrite.allow.includes(PermissionFlagsBits.ReadMessageHistory), true);
  }
  assert.equal(overwrites.filter(({ id }) => id === ALLOWLIST_ROLES[0]).length, 1);
  assert.equal(overwrites.some(({ id }) => id === "id-invalido"), false);
});

test("cada cargo configurado pode fechar uma Allowlist", () => {
  const environment = {
    ALLOWLIST_VIEW_ROLE_IDS: ALLOWLIST_ROLES.join(","),
    ADMIN_ROLE_IDS: "1520917033393586296",
    GLOBAL_TICKET_ROLE_IDS: "1548496770152271992",
  };

  for (const roleId of ALLOWLIST_ROLES) {
    assert.equal(canCloseAllowlist(memberWithRoles([roleId]), environment), true);
  }
});

test("cargos administrativos e globais nao autorizam fechamento de Allowlist", () => {
  const environment = {
    ALLOWLIST_VIEW_ROLE_IDS: ALLOWLIST_ROLES.join(","),
    ADMIN_ROLE_IDS: "1520917033393586296",
    GLOBAL_TICKET_ROLE_IDS: "1548496770152271992",
  };

  assert.equal(
    canCloseAllowlist(memberWithRoles([environment.ADMIN_ROLE_IDS]), environment),
    false,
  );
  assert.equal(
    canCloseAllowlist(
      memberWithRoles([environment.GLOBAL_TICKET_ROLE_IDS]),
      environment,
    ),
    false,
  );
  assert.equal(canCloseAllowlist(memberWithRoles([]), environment), false);
});
