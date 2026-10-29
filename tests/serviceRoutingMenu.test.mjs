import assert from "node:assert/strict";
import test from "node:test";
import { ChannelType, ComponentType, MessageFlags } from "discord.js";
import { SERVICE_ROUTING_ROLES } from "../dist/config/discordResources.js";
import { serviceAssignmentStore } from "../dist/data/serviceAssignmentStore.js";
import {
  buildServiceRoutingComponents,
  requestRoute,
} from "../dist/handlers/serviceAssignmentHandler.js";

function roles(count) {
  return Array.from({ length: count }, (_, index) => ({
    label: `Equipe ${index + 1}`,
    roleId: `${index + 1}`.padStart(18, "1"),
  }));
}

const EXPECTED_ROUTING_ROLES = [
  ["C-Level", "1520917936888352828"],
  ["Administrador", "1520917033393586296"],
  ["Supervisor", "1541221082940313670"],
  ["Moderador", "1520918513328455829"],
  ["Equipe Polícia", "1542600505262608456"],
  ["Equipe Mecânica", "1542601150048632932"],
  ["Equipe Lore", "1542739636898758706"],
  ["Equipe Denúncias", "1542750669520244836"],
  ["Equipe Eventos", "1544080659386077224"],
  ["Equipe Bombeiros", "1547744695462142042"],
  ["Equipe Hospital", "1547744816450764891"],
  ["Equipe Comércios", "1547745022290432043"],
  ["Equipe Creators", "1547745200942751864"],
  ["Equipe Fraternidade", "1521162540825186344"],
  ["Equipe Universidade", "1547745286481387551"],
  ["Equipe Judiciário", "1547745398670622740"],
  ["Equipe Ilegal", "1547745566291787868"],
  ["Equipe Comunicações", "1547745688799150121"],
  ["Equipe Financeiro", "1547745797586554910"],
].map(([label, roleId]) => ({ label, roleId }));

function componentJson(rows) {
  return rows.map((row) => row.toJSON());
}

function selectOptions(rows) {
  return componentJson(rows)
    .flatMap((row) => row.components)
    .filter((component) => component.type === ComponentType.StringSelect)
    .flatMap((select) => select.options);
}

test("development e production compartilham a lista interna original com 19 equipes", () => {
  const previousEnvironment = process.env.APP_ENV;
  const previousDeprecatedValue = process.env.SERVICE_ROUTING_ROLES_JSON;
  try {
    for (const appEnvironment of ["development", "production"]) {
      process.env.APP_ENV = appEnvironment;
      process.env.SERVICE_ROUTING_ROLES_JSON = "[]";
      assert.deepEqual(SERVICE_ROUTING_ROLES, EXPECTED_ROUTING_ROLES);
      assert.equal(selectOptions(
        buildServiceRoutingComponents(SERVICE_ROUTING_ROLES, "ticket", "123", "456"),
      ).length, 19);
    }
  } finally {
    if (previousEnvironment === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = previousEnvironment;
    if (previousDeprecatedValue === undefined) delete process.env.SERVICE_ROUTING_ROLES_JSON;
    else process.env.SERVICE_ROUTING_ROLES_JSON = previousDeprecatedValue;
  }
});

test("Fraternidade e Universidade aparecem uma vez e Parcerias não é equipe", () => {
  assert.equal(SERVICE_ROUTING_ROLES.filter(({ label }) => label === "Equipe Fraternidade").length, 1);
  assert.equal(SERVICE_ROUTING_ROLES.filter(({ label }) => label === "Equipe Universidade").length, 1);
  assert.equal(SERVICE_ROUTING_ROLES.some(({ label }) => /parcerias/i.test(label)), false);
});

test("uma equipe configurada gera um select válido", () => {
  const configured = roles(1);
  const rows = buildServiceRoutingComponents(configured, "ticket", "123", "456");
  assert.equal(rows.length, 1);
  assert.equal(selectOptions(rows).length, 1);
});

test("25 equipes permanecem em um único select", () => {
  const rows = buildServiceRoutingComponents(roles(25), "ticket", "123", "456");
  assert.equal(rows.length, 1);
  assert.equal(selectOptions(rows).length, 25);
});

test("26 equipes são paginadas sem opções vazias, excedentes ou perdidas", () => {
  const configured = roles(26);
  const firstPage = buildServiceRoutingComponents(configured, "ticket", "123", "456", 0);
  const secondPage = buildServiceRoutingComponents(configured, "ticket", "123", "456", 1);
  const firstOptions = selectOptions(firstPage);
  const secondOptions = selectOptions(secondPage);

  assert.equal(firstPage.length, 2);
  assert.equal(secondPage.length, 2);
  assert.equal(firstOptions.length, 25);
  assert.equal(secondOptions.length, 1);
  assert.deepEqual(
    [...firstOptions, ...secondOptions].map(({ value }) => value),
    configured.map(({ roleId }) => roleId),
  );
  for (const page of [firstPage, secondPage]) {
    const optionCount = selectOptions(page).length;
    assert.ok(optionCount >= 1 && optionCount <= 25);
  }
});

function routeHarness(channelId, guildId, staffId, messageId) {
  const edits = [];
  const defers = [];
  const channel = { id: channelId, type: ChannelType.GuildText };
  const interaction = {
    guildId,
    user: { id: staffId },
    message: { id: messageId },
    async deferReply(payload) { defers.push(payload); },
    async editReply(payload) { edits.push(payload); },
  };
  return { interaction, channel, edits, defers };
}

test("encaminhamento após assumir responde claramente quando não há equipes", async () => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const channelId = "123456789012345678";
  const guildId = "223456789012345678";
  const staffId = "323456789012345678";
  const messageId = "423456789012345678";
  const h = routeHarness(channelId, guildId, staffId, messageId);
  try {
    serviceAssignmentStore.registerService({
      channelId,
      guildId,
      serviceKind: "ticket",
      ticketType: "parcerias",
      requesterUserId: `requester-${suffix}`,
      originalChannelName: `parcerias-${suffix}`,
      mainMessageId: messageId,
    });
    assert.equal(serviceAssignmentStore.claim(channelId, staffId, null).changed, true);

    await requestRoute(h.interaction, h.channel, "ticket", []);

    assert.equal(h.defers[0].flags, MessageFlags.Ephemeral);
    assert.match(h.edits.at(-1).content, /nenhuma equipe foi configurada/i);
    assert.deepEqual(h.edits.at(-1).components, []);
  } finally {
    serviceAssignmentStore.remove(channelId);
  }
});

test("encaminhamento após assumir oferece as equipes configuradas", async () => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const channelId = "523456789012345678";
  const guildId = "623456789012345678";
  const staffId = "723456789012345678";
  const messageId = "823456789012345678";
  const h = routeHarness(channelId, guildId, staffId, messageId);
  try {
    serviceAssignmentStore.registerService({
      channelId,
      guildId,
      serviceKind: "ticket",
      ticketType: "parcerias",
      requesterUserId: `requester-${suffix}`,
      originalChannelName: `parcerias-${suffix}`,
      mainMessageId: messageId,
    });
    assert.equal(serviceAssignmentStore.claim(channelId, staffId, null).changed, true);

    await requestRoute(h.interaction, h.channel, "ticket", roles(1));

    assert.match(h.edits.at(-1).content, /Selecione a área/);
    assert.equal(selectOptions(h.edits.at(-1).components).length, 1);
  } finally {
    serviceAssignmentStore.remove(channelId);
  }
});
