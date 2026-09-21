import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  ComponentType,
  EmbedBuilder,
  MessageFlags,
} from "discord.js";
import { serviceAssignmentStore } from "../dist/data/serviceAssignmentStore.js";
import {
  buildServiceMessageUpdate,
  updateServiceMainMessage,
  usesServiceComponentsV2,
} from "../dist/handlers/serviceAssignmentHandler.js";
import { extractTextDisplayContent } from "../dist/handlers/ticketTranscript.js";
import {
  buildPropostaServiceMessage,
  PROPOSTA_SERVICE_BUTTON_IDS,
  rebuildPropostaServiceMessage,
} from "../dist/utils/propostaServiceView.js";

const REQUESTER = "123456789012345678";
const STAFF = "223456789012345678";
const NEXT_STAFF = "323456789012345678";
const AREA = "423456789012345678";

function viewData(overrides = {}) {
  return {
    requesterId: REQUESTER,
    responsibleName: "Empresa Exemplo",
    description: "Proposta detalhada para o servidor.",
    assignedStaffId: null,
    assignedRoleId: null,
    ...overrides,
  };
}

function assignment(overrides = {}) {
  return {
    channelId: "proposal-channel",
    guildId: "guild",
    serviceKind: "proposal",
    ticketType: null,
    denunciaReportId: null,
    denunciaReportStatus: null,
    originalChannelName: "proposta-empresa",
    mainMessageId: "proposal-main-message",
    assignedStaffId: null,
    assignedRoleId: null,
    assignedRoleOverwriteCreated: false,
    isClosing: false,
    createdAt: "2026-09-20 12:00:00",
    updatedAt: "2026-09-20 12:00:00",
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

  const state = container.components.find(({ id }) => id === 100);
  const actionRow = container.components.find(
    ({ type }) => type === ComponentType.ActionRow,
  );
  assert.ok(state);
  assert.ok(actionRow);

  const text = container.components
    .filter(({ type }) => type === ComponentType.TextDisplay)
    .map(({ content }) => content);

  return { container, text, state: state.content, actionRow };
}

test("proposta nova gera Components V2 com Container e a hierarquia visual esperada", () => {
  const payload = buildPropostaServiceMessage(viewData());
  const { container, text } = inspect(payload);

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
  assert.match(text.join("\n"), /## Nova Proposta/);
  assert.match(text.join("\n"), new RegExp(`Olá, <@${REQUESTER}>!`));
  assert.match(text.join("\n"), /\*\*Nome do responsável\*\*\nEmpresa Exemplo/);
  assert.match(text.join("\n"), /\*\*Descrição da proposta\*\*/);
  assert.match(text.join("\n"), /\*\*Status\*\*\nEm análise/);
  assert.equal(text.some((content) => content.includes("Todos os direitos reservados")), false);
  assert.equal("parse" in payload.allowedMentions, false);
  assert.deepEqual(payload.allowedMentions.users, [REQUESTER]);
});

test("botões da proposta permanecem dentro do Container com customIds inalterados", () => {
  const { actionRow } = inspect(buildPropostaServiceMessage(viewData()));

  assert.deepEqual(PROPOSTA_SERVICE_BUTTON_IDS, {
    claim: "proposta_claim",
    route: "proposta_transfer",
    close: "proposta_close",
  });
  assert.deepEqual(
    actionRow.components.map(({ custom_id }) => custom_id),
    ["proposta_claim", "proposta_transfer", "proposta_close"],
  );
});

test("view representa estado inicial, assumido, encaminhado e reassumido", () => {
  const initial = buildPropostaServiceMessage(viewData());
  assert.match(inspect(initial).state, /\*\*Atendente\*\*/);
  assert.doesNotMatch(inspect(initial).state, /\*\*Responsável\*\*/);
  assert.match(inspect(initial).state, /Aguardando atendimento/);
  assert.match(inspect(initial).state, /Geral/);

  const claimed = rebuildPropostaServiceMessage(initial, {
    assignedStaffId: STAFF,
    assignedRoleId: null,
  });
  assert.match(inspect(claimed).state, new RegExp(`<@${STAFF}>`));
  assert.match(inspect(claimed).state, /Geral/);

  const routed = rebuildPropostaServiceMessage(claimed, {
    assignedStaffId: null,
    assignedRoleId: AREA,
  });
  assert.match(inspect(routed).state, /Aguardando atendimento/);
  assert.match(inspect(routed).state, new RegExp(`<@&${AREA}>`));

  const reclaimed = rebuildPropostaServiceMessage(routed, {
    assignedStaffId: NEXT_STAFF,
    assignedRoleId: AREA,
  });
  assert.match(inspect(reclaimed).state, new RegExp(`<@${NEXT_STAFF}>`));
  assert.match(inspect(reclaimed).state, new RegExp(`<@&${AREA}>`));
});

test("proposta V1 é convertida usando o embed apenas como conteúdo imutável", () => {
  const converted = rebuildPropostaServiceMessage({
    content: `<@${REQUESTER}>`,
    components: [],
    embeds: [{
      title: "Nova Proposta",
      fields: [
        { name: "Nome do responsável", value: "Empresa Legada" },
        { name: "Descrição da proposta", value: "Conteúdo legado" },
        { name: "Status", value: "Em análise" },
        { name: "Responsável", value: "valor visual antigo" },
        { name: "Área", value: "área visual antiga" },
      ],
    }],
  }, {
    assignedStaffId: STAFF,
    assignedRoleId: AREA,
  });
  const result = inspect(converted);
  const text = result.text.join("\n");

  assert.match(text, new RegExp(`Olá, <@${REQUESTER}>!`));
  assert.match(text, /Empresa Legada/);
  assert.match(text, /Conteúdo legado/);
  assert.match(text, /\*\*Status\*\*\nEm análise/);
  assert.doesNotMatch(text, /valor visual antigo|área visual antiga/);
  assert.match(result.state, new RegExp(`<@${STAFF}>`));
  assert.match(result.state, new RegExp(`<@&${AREA}>`));
  assert.deepEqual(converted.allowedMentions, { parse: [] });
});

test("conversão V1 limpa content e embed antes do payload V2 na mesma mensagem", async () => {
  const editCalls = [];
  const legacyMessage = {
    id: "proposal-main-message",
    content: `<@${REQUESTER}>`,
    flags: { has: () => false },
    components: [],
    embeds: [new EmbedBuilder()
      .setTitle("Nova Proposta")
      .addFields(
        { name: "Nome do responsável", value: "Empresa Legada" },
        { name: "Descrição da proposta", value: "Conteúdo legado" },
        { name: "Status", value: "Em análise" },
      )],
    async edit(options) {
      editCalls.push(options);
      if (Array.isArray(options.embeds) && options.embeds.length === 0) {
        this.content = "";
        this.embeds = [];
      }
      return this;
    },
  };

  await updateServiceMainMessage(
    legacyMessage,
    assignment({ assignedStaffId: STAFF }),
    "proposal",
  );

  assert.equal(editCalls.length, 2);
  assert.deepEqual(editCalls[0], { content: null, embeds: [], components: [] });
  assert.equal(editCalls[1].flags, MessageFlags.IsComponentsV2);
  assert.equal(legacyMessage.id, "proposal-main-message");
  assert.match(inspect(editCalls[1]).state, new RegExp(`<@${STAFF}>`));
});

test("estado persistido da proposta preserva área e mainMessageId após novo claim", () => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const channelId = `proposal-v2-${suffix}`;
  const mainMessageId = `proposal-main-v2-${suffix}`;

  try {
    const registered = serviceAssignmentStore.registerService({
      channelId,
      guildId: `guild-${suffix}`,
      serviceKind: "proposal",
      ticketType: null,
      originalChannelName: `proposta-empresa-${suffix}`,
      mainMessageId,
    });
    assert.equal(registered.mainMessageId, mainMessageId);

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
  } finally {
    serviceAssignmentStore.remove(channelId);
  }
});

test("integração mantém fallback V1 de denúncia e select de encaminhamento", () => {
  const v1Message = {
    content: "",
    components: [],
    embeds: [new EmbedBuilder()
      .setTitle("Denúncia")
      .addFields(
        { name: "Status", value: "Aberto" },
        { name: "Responsável", value: "Aguardando atendimento" },
        { name: "Área", value: "Geral" },
      )],
  };
  const proposal = assignment();
  const commonTicket = assignment({
    serviceKind: "ticket",
    ticketType: "suporte",
  });
  const denuncia = assignment({
    serviceKind: "ticket",
    ticketType: "denuncia",
    denunciaReportStatus: "OPEN",
  });

  assert.equal(usesServiceComponentsV2(proposal), true);
  assert.equal(usesServiceComponentsV2(commonTicket), true);
  assert.equal(usesServiceComponentsV2(denuncia), false);
  assert.ok(buildServiceMessageUpdate(v1Message, denuncia, "ticket").embeds);

  const source = readFileSync(
    join(process.cwd(), "src", "handlers", "serviceAssignmentHandler.ts"),
    "utf8",
  );
  assert.match(
    source,
    /service_route_area_select:\$\{serviceKind\}:\$\{channel\.id\}:\$\{interaction\.user\.id\}/,
  );
  assert.match(
    source,
    /\^service_route_area_select:\(ticket\|proposal\):/,
  );
});

test("transcript existente extrai os textos relevantes da proposta V2", () => {
  const payload = buildPropostaServiceMessage(viewData());
  const transcriptText = extractTextDisplayContent(payload.components).join("\n");

  assert.match(transcriptText, /Nova Proposta/);
  assert.match(transcriptText, /Empresa Exemplo/);
  assert.match(transcriptText, /Proposta detalhada para o servidor/);
  assert.match(transcriptText, /Aguardando atendimento/);
});
