import assert from "node:assert/strict";
import test from "node:test";
import { MessageFlags } from "discord.js";
import { createDenunciaModal, handleInteraction } from "../dist/events/interactionCreate.js";
import {
  handleDenunciaConfirmationButton,
  requestDenunciaConfirmation,
} from "../dist/handlers/denunciaConfirmationHandler.js";
import { buildDenunciaEvidenceCollectionMessage } from "../dist/handlers/denunciaEvidenceHandler.js";
import { buildInitialDenunciaDataFields } from "../dist/handlers/ticketHandler.js";

const formData = {
  involved: "123 / Jogador",
  occurredAt: "10/09/2026 por volta das 22h",
  description: "Descrição clara do ocorrido",
};

function confirmationCustomId(reply, action) {
  const components = reply.components[0].toJSON().components;
  return components.find(({ custom_id }) => custom_id.includes(`:${action}:`)).custom_id;
}

function modalInteraction() {
  const replies = [];
  return {
    replies,
    interaction: {
      guildId: "123456789012345678",
      user: { id: "223456789012345678" },
      async reply(options) { replies.push(options); },
      async editReply() {},
    },
  };
}

test("modal de denúncia possui exatamente os três campos obrigatórios", () => {
  const modal = createDenunciaModal().toJSON();
  const inputs = modal.components.flatMap((row) => row.components);

  assert.equal(inputs.length, 3);
  assert.deepEqual(
    inputs.map(({ custom_id }) => custom_id),
    ["denuncia_involved", "denuncia_occurred_at", "denuncia_description"],
  );
  assert.equal(inputs.every(({ required }) => required === true), true);
  assert.equal(inputs.some(({ custom_id }) => custom_id === "denuncia_evidence"), false);
});

test("submissão sem evidence mantém a confirmação ephemeral e pode ser cancelada", async () => {
  const replies = [];
  const requestedFields = [];
  const values = {
    denuncia_involved: formData.involved,
    denuncia_occurred_at: formData.occurredAt,
    denuncia_description: formData.description,
  };
  const interaction = {
    customId: "ticket_modal_denuncia",
    guildId: "123456789012345678",
    user: { id: "223456789012345678" },
    fields: {
      getTextInputValue(customId) {
        requestedFields.push(customId);
        return values[customId];
      },
    },
    isStringSelectMenu: () => false,
    isModalSubmit: () => true,
    isRepliable: () => true,
    async reply(options) { replies.push(options); },
  };

  await handleInteraction(interaction);

  assert.deepEqual(requestedFields, Object.keys(values));
  assert.equal(replies.length, 1);
  assert.equal(replies[0].flags, MessageFlags.Ephemeral);

  let created = false;
  await handleDenunciaConfirmationButton({
    customId: confirmationCustomId(replies[0], "cancel"),
    guildId: interaction.guildId,
    user: interaction.user,
    async update(options) {
      assert.match(options.content, /cancelada/i);
    },
  }, async () => { created = true; });
  assert.equal(created, false);
});

test("Confirmar cria a denúncia sem evidence textual", async () => {
  const { interaction, replies } = modalInteraction();
  await requestDenunciaConfirmation(interaction, formData);

  const calls = [];
  await handleDenunciaConfirmationButton({
    customId: confirmationCustomId(replies[0], "confirm"),
    guildId: interaction.guildId,
    user: interaction.user,
    async deferUpdate() {},
    async editReply() {},
  }, async (...args) => { calls.push(args); });

  assert.equal(calls.length, 1);
  const [, type, data, options] = calls[0];
  assert.equal(type, "denuncia");
  assert.deepEqual(data, {
    reason: formData.involved,
    date: formData.occurredAt,
    description: formData.description,
  });
  assert.equal(Object.hasOwn(data, "evidence"), false);
  assert.equal(options.skipInitialDefer, true);
  assert.match(options.denunciaReportId, /^[0-9a-f-]{36}$/);
});

test("embed inicial não contém descrição antiga de evidências", () => {
  const fields = buildInitialDenunciaDataFields({
    reason: formData.involved,
    date: formData.occurredAt,
    description: formData.description,
  });

  assert.deepEqual(fields.map(({ name }) => name), [
    "ID/nome dos envolvidos",
    "Data e horário aproximados",
    "Descrição clara do ocorrido",
  ]);
  assert.equal(fields.some(({ name }) => /evid|prova/i.test(name)), false);
});

test("mensagem oficial de Envio de provas e finalização permanecem disponíveis", () => {
  const message = buildDenunciaEvidenceCollectionMessage("report-1");
  const embed = message.embeds[0].toJSON();
  const button = message.components[0].toJSON().components[0];

  assert.equal(embed.title, "Envio de provas");
  assert.match(embed.description, /envie neste canal todas as provas/i);
  assert.equal(button.custom_id, "denuncia_evidence:finalize:report-1");
  assert.match(button.label, /Finalizar envio de provas/i);
});
