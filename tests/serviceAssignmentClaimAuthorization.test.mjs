import assert from "node:assert/strict";
import test from "node:test";
import { PermissionFlagsBits, PermissionsBitField } from "discord.js";
import { serviceAssignmentStore } from "../dist/data/serviceAssignmentStore.js";
import {
  canClaimService,
  CLAIM_AREA_BYPASS_ROLE_IDS,
} from "../dist/handlers/serviceAssignmentHandler.js";

const FOUNDERS = "1478758261300789491";
const C_LEVEL = "1520917936888352828";
const DESENVOLVIMENTO = "1521163046184288387";
const AREA = "1542750669520244836";

function member(roleIds, canManage = true) {
  return {
    roles: { cache: { has: (roleId) => roleIds.includes(roleId) } },
    permissions: new PermissionsBitField(
      canManage ? [PermissionFlagsBits.ManageChannels] : [],
    ),
  };
}

function assignment(overrides = {}) {
  return {
    serviceKind: "ticket",
    ticketType: "suporte",
    assignedRoleId: AREA,
    ...overrides,
  };
}

test("Founders, C-Level e Desenvolvimento ignoram a área ao assumir tickets", () => {
  assert.deepEqual(CLAIM_AREA_BYPASS_ROLE_IDS, [FOUNDERS, C_LEVEL, DESENVOLVIMENTO]);
  for (const roleId of CLAIM_AREA_BYPASS_ROLE_IDS) {
    assert.equal(canClaimService(member([roleId]), assignment()), true);
  }
});

test("funcionário comum continua dependendo do cargo da área", () => {
  assert.equal(canClaimService(member([]), assignment()), false);
  assert.equal(canClaimService(member([AREA]), assignment()), true);
});

test("cargo especial não dispensa canManageTickets", () => {
  for (const roleId of CLAIM_AREA_BYPASS_ROLE_IDS) {
    assert.equal(canClaimService(member([roleId], false), assignment()), false);
  }
});

test("Propostas e Doações mantêm a autorização anterior", () => {
  for (const service of [
    assignment({ serviceKind: "proposal", ticketType: null }),
    assignment({ ticketType: "doacoes" }),
  ]) {
    assert.equal(canClaimService(member([FOUNDERS]), service), false);
    assert.equal(canClaimService(member([AREA]), service), true);
  }
});

test("atendimentos sem área continuam disponíveis para qualquer staff autorizado", () => {
  assert.equal(canClaimService(member([]), assignment({ assignedRoleId: null })), true);
  assert.equal(
    canClaimService(member([], false), assignment({ assignedRoleId: null })),
    false,
  );
});

test("Parcerias usa atendimento geral sem equipe exclusiva", () => {
  const parcerias = assignment({ ticketType: "parcerias", assignedRoleId: null });
  assert.equal(canClaimService(member([]), parcerias), true);
  assert.equal(canClaimService(member([], false), parcerias), false);
});

test("Fraternidade e Universidade exigem a equipe encaminhada", () => {
  for (const [ticketType, roleId] of [
    ["fraternidade", "1521162540825186344"],
    ["universidade", "1547745286481387551"],
  ]) {
    const routed = assignment({ ticketType, assignedRoleId: roleId });
    assert.equal(canClaimService(member([]), routed), false);
    assert.equal(canClaimService(member([roleId]), routed), true);
  }
});

test("persistência continua impedindo segundo claim e claim durante fechamento", () => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const channelId = `claim-authorization-${suffix}`;
  try {
    serviceAssignmentStore.registerService({
      channelId,
      guildId: `guild-${suffix}`,
      serviceKind: "ticket",
      ticketType: "suporte",
      requesterUserId: `requester-${suffix}`,
      originalChannelName: `suporte-${suffix}`,
      mainMessageId: `message-${suffix}`,
      assignedRoleId: AREA,
    });

    const firstClaim = serviceAssignmentStore.claim(channelId, "staff-1", AREA);
    assert.equal(firstClaim.changed, true);
    assert.equal(serviceAssignmentStore.claim(channelId, "staff-2", AREA).changed, false);

    const closing = serviceAssignmentStore.beginClosing(channelId, "staff-1");
    assert.equal(closing.changed, true);
    assert.equal(serviceAssignmentStore.claim(channelId, "staff-2", AREA).changed, false);
  } finally {
    serviceAssignmentStore.remove(channelId);
  }
});
