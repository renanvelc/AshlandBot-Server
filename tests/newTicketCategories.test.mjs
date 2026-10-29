import assert from "node:assert/strict";
import test from "node:test";
import { TextInputStyle } from "discord.js";
import { SERVICE_ROUTING_ROLES, configuredTicketCategoryIds } from "../dist/config/discordResources.js";
import { createNewTicketModal } from "../dist/events/interactionCreate.js";

const MODALS = {
  fraternidade: {
    title: "Atendimento — Fraternidade",
    subject: "Ex.: Trazer minha fraternidade para Ashland",
    description: "Ex.: Tenho fraternidade com 12 integrantes e gostaria de saber como oficializá-la na universidade.",
  },
  universidade: {
    title: "Atendimento — Universidade",
    subject: "Ex.: Interesse em ingressar como professor",
    description: "Ex.: Gostaria de lecionar Direito na universidade e saber os requisitos para me candidatar.",
  },
  parcerias: {
    title: "Atendimento — Parcerias",
    subject: "Ex.: Parceria com loja de roupas personalizadas",
    description: "Ex.: Tenho uma loja de roupas e cabelos para FiveM e gostaria de propor uma parceria com Ashland.",
  },
};

for (const [type, expected] of Object.entries(MODALS)) {
  test(`modal ${type} possui exatamente os dois campos obrigatórios`, () => {
    const modal = createNewTicketModal(type).toJSON();
    const fields = modal.components.flatMap((row) => row.components);

    assert.equal(modal.custom_id, `ticket_modal_${type}`);
    assert.equal(modal.title, expected.title);
    assert.equal(fields.length, 2);
    assert.deepEqual(fields.map(({ custom_id }) => custom_id), [
      `${type}_subject`,
      `${type}_description`,
    ]);
    assert.deepEqual(fields.map(({ label }) => label), [
      "Qual o assunto do seu atendimento?",
      "Descreva sua solicitação",
    ]);
    assert.deepEqual(fields.map(({ style }) => style), [
      TextInputStyle.Short,
      TextInputStyle.Paragraph,
    ]);
    assert.deepEqual(fields.map(({ placeholder }) => placeholder), [
      expected.subject,
      expected.description,
    ]);
    assert.equal(fields.every(({ required }) => required === true), true);
    assert.equal(fields.every(({ placeholder }) => placeholder.length <= 100), true);
  });
}

test("categorias novas usam as variáveis centralizadas corretas", () => {
  const previous = {
    fraternidade: process.env.FRATERNIDADE_TICKET_CATEGORY_ID,
    universidade: process.env.UNIVERSIDADE_TICKET_CATEGORY_ID,
    parcerias: process.env.PARCERIAS_TICKET_CATEGORY_ID,
  };
  try {
    process.env.FRATERNIDADE_TICKET_CATEGORY_ID = "1563696528206336071";
    process.env.UNIVERSIDADE_TICKET_CATEGORY_ID = "1563696617419440238";
    process.env.PARCERIAS_TICKET_CATEGORY_ID = "1565173075849248818";
    const categories = configuredTicketCategoryIds();
    assert.equal(categories.fraternidade, "1563696528206336071");
    assert.equal(categories.universidade, "1563696617419440238");
    assert.equal(categories.parcerias, "1565173075849248818");
  } finally {
    for (const [type, value] of Object.entries(previous)) {
      const key = `${type.toUpperCase()}_TICKET_CATEGORY_ID`;
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("encaminhamento inclui Fraternidade e Universidade, mas não Parcerias", () => {
  const roles = SERVICE_ROUTING_ROLES;
  assert.ok(roles.some(({ label, roleId }) =>
    label === "Equipe Fraternidade" && roleId === "1521162540825186344"));
  assert.ok(roles.some(({ label, roleId }) =>
    label === "Equipe Universidade" && roleId === "1547745286481387551"));
  assert.equal(roles.some(({ label }) => /parcerias/i.test(label)), false);
});
