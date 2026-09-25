import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ComponentType, MessageFlags } from "discord.js";
import { editAllowlistReviewMainMessage } from "../dist/handlers/allowlistHandler.js";
import { extractTextDisplayContent } from "../dist/handlers/ticketTranscript.js";
import {
  ALLOWLIST_OPEN_CUSTOM_ID,
  buildAllowlistPanelMessage,
} from "../dist/utils/allowlistPanelView.js";
import {
  ALLOWLIST_SERVICE_BUTTON_IDS,
  buildAllowlistServiceMessage,
} from "../dist/utils/allowlistServiceView.js";
import {
  buildAllowlistReviewMessage,
  formatAllowlistAnswers,
} from "../dist/utils/allowlistReviewView.js";

const CANDIDATE = "123456789012345678";
const STAFF = "223456789012345678";
const CHANNEL = "323456789012345678";

function inspectV2(payload) {
  assert.equal(payload.flags, MessageFlags.IsComponentsV2);
  assert.equal("content" in payload, false);
  assert.equal("embeds" in payload, false);
  assert.equal(payload.components.length, 1);

  const container = payload.components[0].toJSON();
  assert.equal(container.type, ComponentType.Container);
  return container;
}

function allText(container) {
  return container.components
    .filter(({ type }) => type === ComponentType.TextDisplay)
    .map(({ content }) => content)
    .join("\n");
}

function actionRows(container) {
  return container.components.filter(({ type }) => type === ComponentType.ActionRow);
}

function reviewData(overrides = {}) {
  return {
    userId: CANDIDATE,
    ticketChannelId: CHANNEL,
    characterName: "Alex Ashland",
    characterAge: "28",
    characterHistory: "História completa do personagem.",
    answers: [
      { question: "O que é RDM?", answer: "Resposta sobre RDM." },
      { question: "O que é VDM?", answer: "Resposta sobre VDM." },
    ],
    status: "awaiting_review",
    ...overrides,
  };
}

test("painel público da Allowlist usa exclusivamente Components V2", () => {
  const payload = buildAllowlistPanelMessage();
  const container = inspectV2(payload);
  const rows = actionRows(container);

  assert.equal(rows.length, 1);
  assert.equal(rows[0].components.length, 1);
  assert.equal(ALLOWLIST_OPEN_CUSTOM_ID, "allowlist_open");
  assert.equal(rows[0].components[0].custom_id, "allowlist_open");
  assert.equal(rows[0].components[0].label, "Iniciar Allowlist");
  assert.equal(rows[0].components[0].emoji.name, "📋");
  const text = allText(container);
  assert.match(text, /Bem-vindo\(a\) a Ashland!/);
  assert.match(text, /Sua história na cidade começa por aqui/);
  assert.match(text, /Para fazer parte de Ashland, você deverá concluir nossa Allowlist/);
  assert.match(text, /Reserve alguns minutos para concluir o processo/);
  assert.match(text, /Responda às perguntas com atenção/);
  assert.match(text, /Evite sair enquanto estiver realizando a Allowlist/);
  assert.match(text, /Leia cada instrução antes de continuar/);
  assert.match(text, /Boa sorte\. Nos vemos na cidade!/);
  assert.doesNotMatch(text, /Sistema de Allowlist/);
});

test("mensagem principal preserva dados, instruções e ações dentro do Container", () => {
  const payload = buildAllowlistServiceMessage({
    candidateUserId: CANDIDATE,
    characterName: "Alex Ashland",
    characterAge: "28",
    characterHistory: "História enviada pelo candidato.",
  });
  const container = inspectV2(payload);
  const text = allText(container);
  const rows = actionRows(container);

  assert.match(text, /Solicitação de Allowlist/);
  assert.match(text, new RegExp(`<@${CANDIDATE}>`));
  assert.doesNotMatch(text, /\*\*Usuário\*\*/);
  assert.match(text, /\*\*Nome do personagem\*\*\nAlex Ashland/);
  assert.match(text, /\*\*Idade do personagem\*\*\n28/);
  assert.match(text, /História enviada pelo candidato/);
  assert.match(text, /PRÓXIMA ETAPA — QUESTIONÁRIO/);
  assert.doesNotMatch(text, /Sua solicitação foi registrada\.\n\nAntes de iniciar/);
  assert.equal(rows.length, 1);
  assert.deepEqual(ALLOWLIST_SERVICE_BUTTON_IDS, {
    questionnaire: "allowlist_questionnaire_start",
    close: "allowlist_ticket_close",
  });
  assert.deepEqual(
    rows[0].components.map(({ custom_id }) => custom_id),
    ["allowlist_questionnaire_start", "allowlist_ticket_close"],
  );
  assert.deepEqual(payload.allowedMentions, { users: [CANDIDATE] });
});

test("história no limite do modal é preservada sem exceder TextDisplay", () => {
  const history = `início-${"x".repeat(3985)}-fim`;
  const payload = buildAllowlistServiceMessage({
    candidateUserId: CANDIDATE,
    characterName: "Alex",
    characterAge: "28",
    characterHistory: history,
  });
  const container = inspectV2(payload);
  const displays = container.components.filter(
    ({ type }) => type === ComponentType.TextDisplay,
  );

  assert.equal(displays.every(({ content }) => content.length <= 4000), true);
  assert.match(allText(container), /início-/);
  assert.match(allText(container), /-fim/);
  assert.match(allText(container), /História do personagem \(continuação 2\)/);
});

test("painel de análise representa espera, aprovação e recusa com dados estruturados", () => {
  const awaiting = inspectV2(buildAllowlistReviewMessage(reviewData()));
  const awaitingText = allText(awaiting);
  const awaitingButtons = actionRows(awaiting)[0].components;

  assert.match(awaitingText, new RegExp(`<@${CANDIDATE}>`));
  assert.match(awaitingText, /Alex Ashland/);
  assert.match(awaitingText, /História completa do personagem/);
  assert.match(awaitingText, /O que é RDM/);
  assert.match(awaitingText, /Aguardando análise da Staff/);
  const answersIndex = awaiting.components.findIndex(
    ({ content }) => content?.includes("**Respostas do questionário**"),
  );
  assert.ok(answersIndex > 0);
  assert.equal(awaiting.components[answersIndex - 1].type, ComponentType.Separator);
  assert.equal(awaiting.components[answersIndex + 1].type, ComponentType.Separator);
  assert.deepEqual(
    awaitingButtons.map(({ custom_id }) => custom_id),
    [
      `allowlist_approve_${CANDIDATE}_${CHANNEL}`,
      `allowlist_reject_${CANDIDATE}_${CHANNEL}`,
    ],
  );
  assert.equal(awaitingButtons.every(({ disabled }) => !disabled), true);

  const approved = inspectV2(buildAllowlistReviewMessage(reviewData({
    status: "approved",
    reviewedByUserId: STAFF,
  })));
  assert.match(allText(approved), new RegExp(`Allowlist aprovada por <@${STAFF}>`));
  assert.equal(actionRows(approved)[0].components.every(({ disabled }) => disabled), true);

  const rejected = inspectV2(buildAllowlistReviewMessage(reviewData({
    status: "rejected",
    reviewedByUserId: STAFF,
    rejectionReason: "História incompatível.",
  })));
  assert.match(allText(rejected), new RegExp(`Allowlist recusada por <@${STAFF}>`));
  assert.match(allText(rejected), /Motivo:\*\* História incompatível/);
  assert.equal(actionRows(rejected)[0].components.every(({ disabled }) => disabled), true);
});

test("respostas e anexo longo mantêm o formato anterior", () => {
  const answers = reviewData().answers;
  assert.equal(
    formatAllowlistAnswers(answers),
    "**1. O que é RDM?**\nResposta sobre RDM.\n\n" +
      "**2. O que é VDM?**\nResposta sobre VDM.\n\n",
  );

  const longView = buildAllowlistReviewMessage(reviewData({
    characterHistory: "h".repeat(1100),
  }));
  const text = allText(inspectV2(longView));
  assert.match(text, /Conteúdo integral no anexo/);
  assert.equal(text.includes("h".repeat(1100)), false);
});

test("painel de análise V1 é limpo e convertido na mesma mensagem", async () => {
  const calls = [];
  const message = {
    id: "review-message",
    flags: { has: () => false },
    async edit(payload) {
      calls.push(payload);
      return this;
    },
  };
  const update = buildAllowlistReviewMessage(reviewData({
    status: "approved",
    reviewedByUserId: STAFF,
  }));

  await editAllowlistReviewMainMessage(message, update);

  assert.equal(message.id, "review-message");
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], { content: null, embeds: [], components: [] });
  assert.equal(calls[1].flags, MessageFlags.IsComponentsV2);
  assert.equal("content" in calls[1], false);
  assert.equal("embeds" in calls[1], false);
});

test("painel de análise já V2 é atualizado em uma única edição", async () => {
  const calls = [];
  const message = {
    flags: { has: (flag) => flag === MessageFlags.IsComponentsV2 },
    async edit(payload) {
      calls.push(payload);
      return this;
    },
  };
  const update = buildAllowlistReviewMessage(reviewData({ status: "approved" }));

  await editAllowlistReviewMainMessage(message, update);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].flags, MessageFlags.IsComponentsV2);
});

test("transcript extrai os dados relevantes da mensagem principal V2", () => {
  const payload = buildAllowlistServiceMessage({
    candidateUserId: CANDIDATE,
    characterName: "Alex Ashland",
    characterAge: "28",
    characterHistory: "História para o transcript.",
  });
  const text = extractTextDisplayContent(payload.components).join("\n");

  assert.match(text, /Alex Ashland/);
  assert.match(text, /História para o transcript/);

  const transcriptSource = readFileSync(
    join(process.cwd(), "src", "handlers", "ticketTranscript.ts"),
    "utf8",
  );
  assert.match(transcriptSource, /allowlistStore\.getAnswers\(ticketChannel\.id\)/);
  assert.match(transcriptSource, /RESPOSTAS DA ALLOWLIST/);
});

test("inventário de customIds e fechamento dedicado permanecem no roteamento", () => {
  const handlerSource = readFileSync(
    join(process.cwd(), "src", "handlers", "allowlistHandler.ts"),
    "utf8",
  );
  const closeSource = readFileSync(
    join(process.cwd(), "src", "handlers", "closeTicket.ts"),
    "utf8",
  );
  const interactionSource = readFileSync(
    join(process.cwd(), "src", "events", "interactionCreate.ts"),
    "utf8",
  );

  for (const customId of [
    "allowlist_modal",
    "allowlist_character_name",
    "allowlist_age",
    "allowlist_history",
    "allowlist_reject_modal_",
    "allowlist_rejection_reason",
    "allowlist_questionnaire_start",
    "allowlist_ticket_close",
    "allowlist_approve_",
    "allowlist_reject_",
  ]) {
    assert.equal(handlerSource.includes(customId), true, customId);
  }
  assert.match(closeSource, /allowlist_close_confirm/);
  assert.match(closeSource, /allowlist_close_cancel/);
  assert.match(handlerSource, /requestCloseAllowlist\(interaction\)/);
  assert.match(interactionSource, /confirmCloseAllowlist\(interaction\)/);
});

test("setup e criação usam as views V2 sem alterar stores ou service assignment", () => {
  const setupSource = readFileSync(
    join(process.cwd(), "src", "commands", "setupAllowlist.ts"),
    "utf8",
  );
  const handlerSource = readFileSync(
    join(process.cwd(), "src", "handlers", "allowlistHandler.ts"),
    "utf8",
  );

  assert.match(setupSource, /buildAllowlistPanelMessage\(\)/);
  assert.doesNotMatch(setupSource, /EmbedBuilder/);
  assert.match(handlerSource, /ticketChannel\.send\(buildAllowlistServiceMessage\(/);
  assert.doesNotMatch(handlerSource, /serviceAssignmentStore|serviceAssignmentHandler/);
});
