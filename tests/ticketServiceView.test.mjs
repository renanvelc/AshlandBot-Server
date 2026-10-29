import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
} from "discord.js";
import { serviceAssignmentStore } from "../dist/data/serviceAssignmentStore.js";
import {
  buildServiceMessageUpdate,
  updateServiceMainMessage,
  usesServiceComponentsV2,
  usesTicketServiceV2,
} from "../dist/handlers/serviceAssignmentHandler.js";
import {
  buildTicketServiceMessage,
  COMMON_TICKET_TYPES,
  isCommonTicketType,
  rebuildTicketServiceMessage,
} from "../dist/utils/ticketServiceView.js";

const REQUESTER = "123456789012345678";
const STAFF = "223456789012345678";
const NEXT_STAFF = "323456789012345678";
const AREA = "423456789012345678";

function viewData(overrides = {}) {
  return {
    type: "bugs",
    requesterMention: `<@${REQUESTER}>`,
    ticketData: {
      subject: "Falha no inventário",
      description: "Os itens não aparecem.",
      location: "Hospital",
      steps: "Abrir o inventário.",
      evidence: "https://example.com/evidence",
    },
    assignedStaffId: null,
    assignedRoleId: null,
    ...overrides,
  };
}

function inspect(payload) {
  assert.equal(payload.flags, MessageFlags.IsComponentsV2);
  assert.equal("content" in payload, false);
  assert.equal("embeds" in payload, false);
  assert.equal(payload.components.length, 1);

  const container = payload.components[0].toJSON();
  assert.equal(container.type, ComponentType.Container);

  const text = container.components
    .filter(({ type }) => type === ComponentType.TextDisplay)
    .map(({ content }) => content);
  const state = container.components.find(({ id }) => id === 100);
  const actionRow = container.components.find(
    ({ type }) => type === ComponentType.ActionRow,
  );
  assert.ok(state);
  assert.ok(actionRow);

  return { container, text, state: state.content, actionRow };
}

function assignment(overrides = {}) {
  return {
    channelId: "channel",
    guildId: "guild",
    serviceKind: "ticket",
    ticketType: "suporte",
    denunciaReportId: null,
    denunciaReportStatus: null,
    originalChannelName: "suporte-user",
    mainMessageId: "main-message",
    assignedStaffId: null,
    assignedRoleId: null,
    assignedRoleOverwriteCreated: false,
    isClosing: false,
    createdAt: "2026-09-20 12:00:00",
    updatedAt: "2026-09-20 12:00:00",
    ...overrides,
  };
}

test("todos os tipos comuns geram payload Components V2 sem content ou embeds", () => {
  assert.deepEqual(COMMON_TICKET_TYPES, [
    "suporte",
    "bugs",
    "eventos",
    "creators",
    "lore",
    "financeiro",
    "doacoes",
    "ilegal",
    "fraternidade",
    "universidade",
    "parcerias",
  ]);

  for (const type of COMMON_TICKET_TYPES) {
    inspect(buildTicketServiceMessage(viewData({ type })));
  }
  assert.equal(isCommonTicketType("denuncia"), false);
});

test("cinco botões permanecem na mesma Action Row dentro do Container", () => {
  const { actionRow } = inspect(buildTicketServiceMessage(viewData()));

  assert.deepEqual(
    actionRow.components.map(({ custom_id }) => custom_id),
    ["ticket_claim", "ticket_transfer", "ticket_notify", "ticket_add_player", "ticket_close"],
  );
  assert.deepEqual(
    actionRow.components.map(({ style }) => style),
    Array(5).fill(ButtonStyle.Secondary),
  );
  assert.deepEqual(
    actionRow.components.map(({ emoji }) => emoji.name),
    ["✋", "➡️", "🔔", "➕", "🔒"],
  );
  assert.equal(actionRow.components[2].label, "Notificar");
  assert.equal(actionRow.components[3].label, "Adicionar");
});

test("hierarquia visual separa introdução, formulário, estado e ações", () => {
  const { container, text } = inspect(buildTicketServiceMessage(viewData()));

  assert.deepEqual(
    container.components.map(({ type }) => type),
    [
      ComponentType.TextDisplay,
      ComponentType.TextDisplay,
      ComponentType.Separator,
      ComponentType.TextDisplay,
      ComponentType.Separator,
      ComponentType.TextDisplay,
      ComponentType.Separator,
      ComponentType.ActionRow,
    ],
  );
  assert.match(text[1], new RegExp(`Olá, <@${REQUESTER}>!`));
  assert.match(text[1], /Seu relatório foi registrado/);
  assert.equal(text.some((content) => content.includes("**Usuário**")), false);
  assert.equal(text.some((content) => content.includes("Todos os direitos reservados")), false);
  assert.equal(text.some((content) => content.includes("<t:")), false);
});

test("campos específicos de bugs e eventos permanecem na seção do formulário", () => {
  const bugText = inspect(buildTicketServiceMessage(viewData())).text.join("\n");
  for (const label of [
    "Título do bug",
    "Onde aconteceu?",
    "Descrição",
    "Como reproduzir?",
    "Evidências",
  ]) {
    assert.match(bugText, new RegExp(`\\*\\*${label.replace("?", "\\?")}\\*\\*`));
  }

  const eventText = inspect(buildTicketServiceMessage(viewData({
    type: "eventos",
    ticketData: {
      subject: "Corrida",
      reason: "Competição",
      date: "Domingo",
      description: "Evento semanal",
      evidence: "Informações extras",
    },
  }))).text.join("\n");
  for (const label of [
    "Nome do evento",
    "Tipo de evento",
    "Data / período",
    "Descrição",
    "Informações adicionais",
  ]) {
    assert.ok(eventText.includes(`**${label}**`));
  }
});

test("view representa estados inicial, assumido, encaminhado e reassumido", () => {
  const initial = buildTicketServiceMessage(viewData());
  assert.match(inspect(initial).state, /Aguardando atendimento/);
  assert.match(inspect(initial).state, /Geral/);

  const claimed = rebuildTicketServiceMessage(initial, {
    assignedStaffId: STAFF,
    assignedRoleId: null,
  });
  assert.match(inspect(claimed).state, new RegExp(`<@${STAFF}>`));
  assert.match(inspect(claimed).state, /Geral/);

  const routed = rebuildTicketServiceMessage(claimed, {
    assignedStaffId: null,
    assignedRoleId: AREA,
  });
  assert.match(inspect(routed).state, /Aguardando atendimento/);
  assert.match(inspect(routed).state, new RegExp(`<@&${AREA}>`));

  const reclaimed = rebuildTicketServiceMessage(routed, {
    assignedStaffId: NEXT_STAFF,
    assignedRoleId: AREA,
  });
  assert.match(inspect(reclaimed).state, new RegExp(`<@${NEXT_STAFF}>`));
  assert.match(inspect(reclaimed).state, new RegExp(`<@&${AREA}>`));
  for (const payload of [initial, claimed, routed, reclaimed]) {
    assert.deepEqual(
      inspect(payload).actionRow.components.map(({ custom_id }) => custom_id),
      ["ticket_claim", "ticket_transfer", "ticket_notify", "ticket_add_player", "ticket_close"],
    );
  }
});

test("ticket comum V1 é convertido usando embed apenas como conteúdo imutável", () => {
  const legacyMessage = {
    components: [],
    embeds: [{
      title: "Solicitação de Suporte",
      description: "Descrição original",
      fields: [
        { name: "Usuário", value: `<@${REQUESTER}>` },
        { name: "Assunto", value: "Ajuda" },
        { name: "Responsável", value: "valor visual antigo" },
        { name: "Área", value: "área visual antiga" },
      ],
      footer: { text: "Ashland Roleplay" },
      timestamp: "2026-09-20T12:00:00.000Z",
    }],
  };
  const converted = rebuildTicketServiceMessage(legacyMessage, {
    assignedStaffId: STAFF,
    assignedRoleId: AREA,
  });
  const result = inspect(converted);

  assert.ok(result.text.some((content) => content.includes("Descrição original")));
  assert.ok(result.text.some((content) => content.includes("**Assunto**\nAjuda")));
  assert.ok(result.text.some((content) => content.includes(`Olá, <@${REQUESTER}>!`)));
  assert.equal(result.text.some((content) => content.includes("**Usuário**")), false);
  assert.equal(result.text.some((content) => content.includes("valor visual antigo")), false);
  assert.match(result.state, new RegExp(`<@${STAFF}>`));
  assert.match(result.state, new RegExp(`<@&${AREA}>`));
  assert.equal(result.actionRow.components[2].custom_id, "ticket_notify");
});

test("conversão V1 limpa o legado antes do payload V2 sem perder os dados", async () => {
  const editCalls = [];
  const legacyMessage = {
    flags: { has: () => false },
    components: [],
    embeds: [{
      title: "Solicitação de Suporte",
      description: "Conteúdo legado preservado",
      fields: [{ name: "Assunto", value: "Ajuda" }],
    }],
    async edit(options) {
      editCalls.push(options);
      if (Array.isArray(options.embeds) && options.embeds.length === 0) {
        this.embeds = [];
      }
      return this;
    },
  };

  await updateServiceMainMessage(
    legacyMessage,
    assignment({ assignedStaffId: STAFF }),
    "ticket",
  );

  assert.equal(editCalls.length, 2);
  assert.deepEqual(editCalls[0], { content: null, embeds: [], components: [] });
  assert.equal(editCalls[1].flags, MessageFlags.IsComponentsV2);
  const text = inspect(editCalls[1]).text.join("\n");
  assert.match(text, /Conteúdo legado preservado/);
  assert.match(text, new RegExp(`<@${STAFF}>`));
});

test("editor genérico preserva fallback V1 de denúncia e separa proposta V2", () => {
  const message = {
    components: [],
    embeds: [new EmbedBuilder()
      .setTitle("Atendimento V1")
      .addFields(
        { name: "Status", value: "🔴 Aberto" },
        { name: "Responsável", value: "Aguardando atendimento" },
        { name: "Área", value: "Geral" },
      )],
  };
  const denuncia = assignment({
    ticketType: "denuncia",
    denunciaReportStatus: "OPEN",
  });
  const proposal = assignment({
    serviceKind: "proposal",
    ticketType: null,
  });

  assert.equal(usesTicketServiceV2(denuncia), false);
  assert.equal(usesTicketServiceV2(proposal), false);
  assert.equal(usesServiceComponentsV2(denuncia), false);
  assert.equal(usesServiceComponentsV2(proposal), true);
  assert.ok(buildServiceMessageUpdate(message, denuncia, "ticket").embeds);
  assert.equal(
    buildServiceMessageUpdate({
      content: `<@${REQUESTER}>`,
      components: [],
      embeds: [new EmbedBuilder()
        .setTitle("Nova Proposta")
        .addFields(
          { name: "Nome do responsável", value: "Empresa" },
          { name: "Descrição da proposta", value: "Descrição" },
          { name: "Status", value: "Em análise" },
        )],
    }, proposal, "proposal").flags,
    MessageFlags.IsComponentsV2,
  );
});

test("estado persistido suporta encaminhar e assumir novamente mantendo área", () => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const channelId = `ticket-v2-${suffix}`;
  const mainMessageId = `main-v2-${suffix}`;

  try {
    const registered = serviceAssignmentStore.registerService({
      channelId,
      guildId: `guild-${suffix}`,
      serviceKind: "ticket",
      ticketType: "ilegal",
      requesterUserId: REQUESTER,
      originalChannelName: `ilegal-user-${suffix}`,
      mainMessageId,
    });
    assert.equal(registered.mainMessageId, mainMessageId);
    assert.equal(registered.requesterUserId, REQUESTER);

    const claimed = serviceAssignmentStore.claim(channelId, STAFF, null);
    assert.equal(claimed.changed, true);
    const routed = serviceAssignmentStore.routeToRole(channelId, STAFF, AREA);
    assert.equal(routed.changed, true);
    assert.equal(routed.assignment.assignedStaffId, null);
    assert.equal(routed.assignment.assignedRoleId, AREA);

    const reclaimed = serviceAssignmentStore.claim(channelId, NEXT_STAFF, AREA);
    assert.equal(reclaimed.changed, true);
    assert.equal(reclaimed.assignment.assignedStaffId, NEXT_STAFF);
    assert.equal(reclaimed.assignment.assignedRoleId, AREA);
    assert.equal(reclaimed.assignment.mainMessageId, mainMessageId);
    assert.equal(reclaimed.assignment.requesterUserId, REQUESTER);

    const closing = serviceAssignmentStore.beginClosing(channelId, NEXT_STAFF);
    assert.equal(closing.changed, true);
    assert.equal(closing.assignment.requesterUserId, REQUESTER);
    assert.equal(serviceAssignmentStore.cancelClosing(channelId, NEXT_STAFF), true);
  } finally {
    serviceAssignmentStore.remove(channelId);
  }
});

test("criação e atualização mantêm separação explícita e usam mainMessageId", () => {
  const ticketSource = readFileSync(
    join(process.cwd(), "src", "handlers", "ticketHandler.ts"),
    "utf8",
  );
  const assignmentSource = readFileSync(
    join(process.cwd(), "src", "handlers", "serviceAssignmentHandler.ts"),
    "utf8",
  );
  const proposalSource = readFileSync(
    join(process.cwd(), "src", "handlers", "propostaHandler.ts"),
    "utf8",
  );

  assert.match(ticketSource, /if \(isCommonTicketType\(type\)\)/);
  assert.match(ticketSource, /else if \(type === "denuncia"\)/);
  assert.match(assignmentSource, /channel\.messages\.fetch\(routeOutcome\.mainMessageId\)/);
  assert.match(assignmentSource, /buildServiceStateEmbeds\(message, assignment\)/);
  assert.match(proposalSource, /buildPropostaServiceMessage\(/);
  assert.doesNotMatch(proposalSource, /new EmbedBuilder\(\)/);
});
