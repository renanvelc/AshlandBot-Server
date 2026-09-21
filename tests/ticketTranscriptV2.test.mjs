import assert from "node:assert/strict";
import test from "node:test";
import {
  extractTextDisplayContent,
  serializeTranscriptEmbeds,
} from "../dist/handlers/ticketTranscript.js";
import { buildTicketServiceMessage } from "../dist/utils/ticketServiceView.js";
import { buildDenunciaServiceMessage } from "../dist/utils/denunciaServiceView.js";
import {
  buildDenunciaEvidenceCollectionMessage,
  buildDenunciaEvidenceFinalizedMessage,
} from "../dist/utils/denunciaEvidenceView.js";

test("transcript mantém serialização existente de embed V1", () => {
  const output = serializeTranscriptEmbeds([{
    title: "Nova Denúncia",
    description: "Descrição da denúncia",
    url: "https://example.com",
  }]);

  assert.match(output, /Título: Nova Denúncia/);
  assert.match(output, /Descrição: Descrição da denúncia/);
  assert.match(output, /URL: https:\/\/example\.com/);
});

test("transcript extrai todo texto relevante do Container V2", () => {
  const payload = buildTicketServiceMessage({
    type: "suporte",
    requesterMention: "<@123456789012345678>",
    ticketData: {
      subject: "Problema de acesso",
      description: "Não consigo entrar no servidor.",
    },
    assignedStaffId: "223456789012345678",
    assignedRoleId: "323456789012345678",
  });
  const content = extractTextDisplayContent(payload.components).join("\n");

  assert.match(content, /Solicitação de Suporte/);
  assert.match(content, /Problema de acesso/);
  assert.match(content, /Não consigo entrar no servidor/);
  assert.match(content, /<@223456789012345678>/);
  assert.match(content, /<@&323456789012345678>/);
});

test("transcript extrai denúncia que nasceu diretamente em V2", () => {
  const payload = buildDenunciaServiceMessage({
    authorId: "123456789012345678",
    involved: "42 / Jogador",
    approximateDate: "21/09/2026 às 20h",
    description: "Descrição estruturada da denúncia.",
    reportStatus: "OPEN",
    assignedStaffId: null,
    assignedRoleId: "323456789012345678",
  });
  const content = extractTextDisplayContent(payload.components).join("\n");

  assert.match(content, /Nova Denúncia/);
  assert.match(content, /42 \/ Jogador/);
  assert.match(content, /21\/09\/2026 às 20h/);
  assert.match(content, /Descrição estruturada da denúncia/);
  assert.match(content, /🔴 Aberto/);
  assert.match(content, /Aguardando atendimento/);
  assert.match(content, /<@&323456789012345678>/);
});

test("transcript extrai painel de evidências COLLECTING V2", () => {
  const payload = buildDenunciaEvidenceCollectionMessage("report-transcript");
  const content = extractTextDisplayContent(payload.components).join("\n");

  assert.match(content, /Envio de provas/);
  assert.match(content, /envie neste canal todas as provas/);
  assert.match(content, /Finalizar envio de provas/);
  assert.match(content, /pelo menos uma prova válida/);
});

test("transcript extrai painel de evidências FINALIZED V2", () => {
  const payload = buildDenunciaEvidenceFinalizedMessage(2);
  const content = extractTextDisplayContent(payload.components).join("\n");

  assert.match(content, /Provas finalizadas/);
  assert.match(content, /2 evidências/);
  assert.match(content, /material está pronto para ser encaminhado/);
});
