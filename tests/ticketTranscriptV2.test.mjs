import assert from "node:assert/strict";
import test from "node:test";
import {
  extractTextDisplayContent,
  serializeTranscriptEmbeds,
} from "../dist/handlers/ticketTranscript.js";
import { buildTicketServiceMessage } from "../dist/utils/ticketServiceView.js";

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
