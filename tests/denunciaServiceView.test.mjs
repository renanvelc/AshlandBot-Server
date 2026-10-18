import assert from "node:assert/strict";
import test from "node:test";
import {
  ButtonStyle,
  ComponentType,
  MessageFlags,
} from "discord.js";
import {
  buildDenunciaServiceMessage,
} from "../dist/utils/denunciaServiceView.js";
import { DENUNCIA_STATUS_LABELS } from "../dist/utils/denunciaStatusPresentation.js";

const AUTHOR = "123456789012345678";
const STAFF = "223456789012345678";
const AREA = "323456789012345678";

function viewData(overrides = {}) {
  return {
    authorId: AUTHOR,
    involved: "John Doe (42)",
    approximateDate: "20/09/2026 por volta das 22h",
    description: "Descrição detalhada do ocorrido.",
    reportStatus: "OPEN",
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
  const actionRow = container.components.find(
    ({ type }) => type === ComponentType.ActionRow,
  );
  assert.ok(actionRow);

  return { container, text, allText: text.join("\n"), actionRow };
}

test("gera a estrutura pura de Components V2 com ações dentro do Container", () => {
  const payload = buildDenunciaServiceMessage(viewData());
  const { container, actionRow } = inspect(payload);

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
  assert.ok(container.components.includes(actionRow));
});

test("renderiza os dados estruturados da denúncia sem IDs técnicos", () => {
  const { allText } = inspect(buildDenunciaServiceMessage(viewData()));

  assert.match(allText, /## Nova Denúncia/);
  assert.ok(allText.includes(`<@${AUTHOR}>`));
  assert.ok(allText.includes("John Doe (42)"));
  assert.ok(allText.includes("20/09/2026 por volta das 22h"));
  assert.ok(allText.includes("Descrição detalhada do ocorrido."));
  assert.equal(allText.includes("reportId"), false);
});

test("renderiza os três status válidos pela apresentação compartilhada", () => {
  for (const status of ["OPEN", "IN_ANALYSIS", "COMPLETED"]) {
    const { allText } = inspect(buildDenunciaServiceMessage(
      viewData({ reportStatus: status }),
    ));
    assert.ok(allText.includes(DENUNCIA_STATUS_LABELS[status]));
  }

  assert.equal(DENUNCIA_STATUS_LABELS.OPEN, "🔴 Aberto");
  assert.equal(DENUNCIA_STATUS_LABELS.IN_ANALYSIS, "🟡 Em análise");
  assert.equal(DENUNCIA_STATUS_LABELS.COMPLETED, "🟢 Concluso");
});

test("renderiza responsável e área a partir do estado recebido", () => {
  const initial = inspect(buildDenunciaServiceMessage(viewData())).allText;
  assert.ok(initial.includes("Aguardando atendimento"));
  assert.ok(initial.includes("Não encaminhada"));

  const assigned = inspect(buildDenunciaServiceMessage(viewData({
    assignedStaffId: STAFF,
    assignedRoleId: AREA,
  }))).allText;
  assert.ok(assigned.includes(`<@${STAFF}>`));
  assert.ok(assigned.includes(`<@&${AREA}>`));
});

test("preserva cinco botões na ordem, estilos e estado visual esperados", () => {
  const initial = inspect(buildDenunciaServiceMessage(viewData())).actionRow.components;
  assert.deepEqual(
    initial.map(({ custom_id }) => custom_id),
    ["ticket_claim", "ticket_transfer", "ticket_notify", "ticket_add_player", "ticket_close"],
  );
  assert.deepEqual(
    initial.map(({ style }) => style),
    Array(5).fill(ButtonStyle.Secondary),
  );
  assert.equal(initial[0].disabled ?? false, false);
  assert.equal(initial[2].label, "Notificar");
  assert.equal(initial[3].label, "Adicionar");
  assert.deepEqual(
    initial.map(({ emoji }) => emoji.name),
    ["✋", "➡️", "🔔", "➕", "🔒"],
  );

  const assigned = inspect(buildDenunciaServiceMessage(viewData({
    assignedStaffId: STAFF,
  }))).actionRow.components;
  assert.equal(assigned[0].style, ButtonStyle.Secondary);
  assert.equal(assigned[0].disabled, true);
  assert.equal(assigned[0].label, "✓ Assumido");
});

test("preserva caracteres especiais, emoji e descrição com 2.000 caracteres", () => {
  const descriptionPrefix = "🚨 ação & reação — çãõ <tag> `código` ";
  const description = descriptionPrefix + "x".repeat(2_000 - descriptionPrefix.length);
  assert.equal(description.length, 2_000);

  const { text, allText } = inspect(buildDenunciaServiceMessage(viewData({
    involved: "José d'Ávila & João 🚗",
    approximateDate: "sábado, às 23h — após o evento",
    description,
  })));

  assert.ok(allText.includes("José d'Ávila & João 🚗"));
  assert.ok(allText.includes("sábado, às 23h — após o evento"));
  assert.ok(allText.includes(description));
  assert.ok(text.every((content) => content.length <= 4_000));
});

test("allowedMentions libera somente autor, responsável e área estruturados", () => {
  const maliciousText = "@everyone @here <@999999999999999999> <@&888888888888888888>";
  const payload = buildDenunciaServiceMessage(viewData({
    involved: maliciousText,
    approximateDate: maliciousText,
    description: maliciousText,
    assignedStaffId: STAFF,
    assignedRoleId: AREA,
  }));
  const { allText } = inspect(payload);

  assert.ok(allText.includes(maliciousText));
  assert.deepEqual(payload.allowedMentions, {
    parse: [],
    users: [AUTHOR, STAFF],
    roles: [AREA],
  });
  assert.equal(payload.allowedMentions.users.includes("999999999999999999"), false);
  assert.equal(payload.allowedMentions.roles.includes("888888888888888888"), false);
});
