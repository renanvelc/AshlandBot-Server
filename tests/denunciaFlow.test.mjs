import assert from "node:assert/strict";
import test from "node:test";
import {
  ButtonStyle,
  ComponentType,
  MessageFlags,
  PermissionFlagsBits,
} from "discord.js";
import {
  createDenunciaModal,
  createIlegalModal,
  handleInteraction,
} from "../dist/events/interactionCreate.js";
import {
  handleDenunciaConfirmationButton,
  requestDenunciaConfirmation,
} from "../dist/handlers/denunciaConfirmationHandler.js";
import { buildDenunciaEvidenceCollectionMessage } from "../dist/handlers/denunciaEvidenceHandler.js";
import {
  buildDenunciaReportRegistrationInput,
  buildInitialDenunciaDataFields,
  createTicket,
  ILEGAL_TICKET_CATEGORY_ID,
} from "../dist/handlers/ticketHandler.js";
import { INITIAL_TICKET_ROLE_IDS } from "../dist/utils/ticketVisibility.js";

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

test("seleção Ilegal abre o formulário comum com assunto e descrição", async () => {
  const shownModals = [];
  const interaction = {
    customId: "ticket_type",
    values: ["ilegal"],
    isStringSelectMenu: () => true,
    async showModal(modal) { shownModals.push(modal.toJSON()); },
  };

  await handleInteraction(interaction);

  assert.equal(shownModals.length, 1);
  assert.deepEqual(shownModals[0], createIlegalModal().toJSON());
  assert.equal(shownModals[0].custom_id, "ticket_modal_ilegal");
  assert.deepEqual(
    shownModals[0].components.flatMap((row) => row.components)
      .map(({ custom_id }) => custom_id),
    ["ilegal_subject", "ilegal_description"],
  );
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

test("criação mapeia o estado original do modal para a persistência estruturada", () => {
  const persisted = buildDenunciaReportRegistrationInput(
    {
      reportId: "report-1",
      ticketChannelId: "channel-1",
      guildId: "guild-1",
      authorId: "author-1",
    },
    {
      reason: formData.involved,
      date: formData.occurredAt,
      description: formData.description,
    },
  );

  assert.deepEqual(persisted, {
    reportId: "report-1",
    ticketChannelId: "channel-1",
    guildId: "guild-1",
    authorId: "author-1",
    involved: formData.involved,
    approximateDate: formData.occurredAt,
    description: formData.description,
  });
});

test("helper V1 legado não contém descrição antiga de evidências", () => {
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
  const container = message.components[0].toJSON();
  const text = container.components
    .filter(({ type }) => type === ComponentType.TextDisplay)
    .map(({ content }) => content)
    .join("\n");
  const actionRow = container.components.find(
    ({ type }) => type === ComponentType.ActionRow,
  );
  const [button] = actionRow.components;

  assert.equal(message.flags, MessageFlags.IsComponentsV2);
  assert.match(text, /Envio de provas/);
  assert.match(text, /envie neste canal todas as provas/i);
  assert.equal(button.custom_id, "denuncia_evidence:finalize:report-1");
  assert.match(button.label, /Finalizar envio de provas/i);
});

function creationHarness({ failMainSend = false } = {}) {
  const events = [];
  const sends = [];
  const assignments = [];
  const reports = [];
  const collectionMessages = [];
  const bridgeCalls = [];
  const replies = [];
  const channelCreates = [];
  const channel = {
    id: "423456789012345678",
    toString: () => "<#423456789012345678>",
    async send(payload) {
      const index = sends.length;
      events.push(index === 0 ? "main:send" : "evidence:send");
      if (index === 0 && failMainSend) throw new Error("main send failed");
      sends.push(payload);
      return { id: index === 0 ? "523456789012345678" : "623456789012345678" };
    },
  };
  const interaction = {
    deferred: true,
    user: { id: "223456789012345678" },
    member: {
      id: "223456789012345678",
      displayName: "Denunciante Teste",
      user: { username: "Denunciante" },
      toString: () => "<@223456789012345678>",
    },
    client: { user: { id: "323456789012345678" } },
    guild: {
      id: "123456789012345678",
      roles: { everyone: { id: "123456789012345678" } },
      channels: {
        cache: { find: () => undefined, get: () => undefined },
        async create(options) {
          events.push("channel:create");
          channelCreates.push(options);
          return channel;
        },
      },
    },
    async editReply(payload) {
      events.push("reply");
      replies.push(payload);
    },
  };
  const dependencies = {
    assignmentStore: {
      findByOriginalChannelName: () => [],
      registerService(input) {
        events.push("assignment:register");
        assignments.push(input);
        return input;
      },
    },
    reportStore: {
      registerReport(input) {
        events.push("report:register");
        reports.push(input);
        return input;
      },
      setCollectionMessageId(reportId, channelId, messageId) {
        events.push("evidence:persist-id");
        collectionMessages.push({ reportId, channelId, messageId });
        return true;
      },
    },
    bridgeCreatedTicket(input) {
      events.push("bridge");
      bridgeCalls.push(input);
      return Promise.resolve({ kind: "published", status: 201 });
    },
  };
  return {
    interaction,
    dependencies,
    events,
    sends,
    assignments,
    reports,
    collectionMessages,
    bridgeCalls,
    replies,
    channelCreates,
  };
}

async function withDenunciaCategory(action) {
  const previous = process.env.DENUNCIA_TICKET_CATEGORY_ID;
  process.env.DENUNCIA_TICKET_CATEGORY_ID = "723456789012345678";
  try {
    await action();
  } finally {
    if (previous === undefined) delete process.env.DENUNCIA_TICKET_CATEGORY_ID;
    else process.env.DENUNCIA_TICKET_CATEGORY_ID = previous;
  }
}

test("todos os tickets comuns persistem o autor original da interação", async () => {
  const categoryVariables = {
    suporte: "SUPPORT_TICKET_CATEGORY_ID",
    bugs: "BUGS_TICKET_CATEGORY_ID",
    eventos: "EVENTOS_TICKET_CATEGORY_ID",
    creators: "CREATORS_TICKET_CATEGORY_ID",
    lore: "LORE_TICKET_CATEGORY_ID",
    financeiro: "FINANCEIRO_TICKET_CATEGORY_ID",
    doacoes: "DOACOES_TICKET_CATEGORY_ID",
    ilegal: null,
    fraternidade: "FRATERNIDADE_TICKET_CATEGORY_ID",
    universidade: "UNIVERSIDADE_TICKET_CATEGORY_ID",
    parcerias: "PARCERIAS_TICKET_CATEGORY_ID",
  };
  const previousValues = Object.fromEntries(
    [...Object.values(categoryVariables).filter(Boolean), "GLOBAL_TICKET_ROLE_IDS"]
      .map((name) => [name, process.env[name]]),
  );

  try {
    process.env.GLOBAL_TICKET_ROLE_IDS = "1520917936888352828";
    for (const [type, variable] of Object.entries(categoryVariables)) {
      if (variable) process.env[variable] = "723456789012345678";
      const h = creationHarness();
      await createTicket(
        h.interaction,
        type,
        { subject: `Assunto ${type}`, description: `Descrição ${type}` },
        { skipInitialDefer: true },
        h.dependencies,
      );

      assert.equal(h.assignments.length, 1, type);
      assert.equal(h.assignments[0].ticketType, type);
      assert.equal(h.assignments[0].requesterUserId, h.interaction.user.id);
      assert.equal(h.reports.length, 0);
    }
  } finally {
    for (const [name, value] of Object.entries(previousValues)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("ticket Ilegal usa categoria fixa, canal privado, autor persistido e painel V2", async () => {
  const previousGlobalRoles = process.env.GLOBAL_TICKET_ROLE_IDS;
  process.env.GLOBAL_TICKET_ROLE_IDS = "1520917936888352828";
  const h = creationHarness();

  try {
    await createTicket(
      h.interaction,
      "ilegal",
      { subject: "Organização", description: "Solicitação confidencial" },
      { skipInitialDefer: true },
      h.dependencies,
    );
  } finally {
    if (previousGlobalRoles === undefined) delete process.env.GLOBAL_TICKET_ROLE_IDS;
    else process.env.GLOBAL_TICKET_ROLE_IDS = previousGlobalRoles;
  }

  assert.equal(ILEGAL_TICKET_CATEGORY_ID, "1560795330646376549");
  assert.equal(h.channelCreates.length, 1);
  assert.equal(h.channelCreates[0].parent, ILEGAL_TICKET_CATEGORY_ID);
  const overwrites = h.channelCreates[0].permissionOverwrites;
  assert.deepEqual(overwrites.slice(0, 3).map(({ id }) => id), [
    h.interaction.guild.roles.everyone.id,
    h.interaction.client.user.id,
    h.interaction.user.id,
  ]);
  assert.ok(overwrites[0].deny.includes(PermissionFlagsBits.ViewChannel));
  assert.deepEqual(overwrites.slice(3).map(({ id }) => id), [
    "1520917936888352828",
    "1547745566291787868",
    "1548456025508675697",
  ]);
  for (const roleId of ["1547745566291787868", "1548456025508675697"]) {
    const roleOverwrite = overwrites.find(({ id }) => id === roleId);
    assert.deepEqual(roleOverwrite.allow, [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
    ]);
    assert.equal(roleOverwrite.allow.includes(PermissionFlagsBits.ManageChannels), false);
    assert.equal(roleOverwrite.allow.includes(PermissionFlagsBits.ManageRoles), false);
  }

  assert.equal(h.assignments[0].ticketType, "ilegal");
  assert.equal(h.assignments[0].requesterUserId, h.interaction.user.id);
  assert.equal(h.sends[0].flags, MessageFlags.IsComponentsV2);
  const container = h.sends[0].components[0].toJSON();
  const row = container.components.find(({ type }) => type === ComponentType.ActionRow);
  assert.deepEqual(
    row.components.map(({ style }) => style),
    Array(5).fill(ButtonStyle.Secondary),
  );
  assert.deepEqual(
    row.components.map(({ emoji }) => emoji.name),
    ["✋", "➡️", "🔔", "➕", "🔒"],
  );
});

test("createTicket envia denúncia principal diretamente em V2 e persiste o mesmo ID", async () => {
  await withDenunciaCategory(async () => {
    const h = creationHarness();
    await createTicket(
      h.interaction,
      "denuncia",
      {
        reason: `${formData.involved} @everyone <@999999999999999999>`,
        date: `${formData.occurredAt} @here`,
        description: `${formData.description} 🔥`,
      },
      { skipInitialDefer: true, denunciaReportId: "report-v2" },
      h.dependencies,
    );

    assert.equal(h.sends.length, 2);
    const [main, evidence] = h.sends;
    assert.equal(main.flags, MessageFlags.IsComponentsV2);
    assert.equal(Object.hasOwn(main, "content"), false);
    assert.equal(Object.hasOwn(main, "embeds"), false);
    assert.equal(main.components.length, 1);
    const container = main.components[0].toJSON();
    assert.equal(container.type, ComponentType.Container);
    const actionRow = container.components.find(
      ({ type }) => type === ComponentType.ActionRow,
    );
    assert.deepEqual(
      actionRow.components.map(({ custom_id }) => custom_id),
      ["ticket_claim", "ticket_transfer", "ticket_notify", "ticket_add_player", "ticket_close"],
    );
    const text = container.components
      .filter(({ type }) => type === ComponentType.TextDisplay)
      .map(({ content }) => content)
      .join("\n");
    assert.match(text, /<@223456789012345678>/);
    assert.match(text, /123 \/ Jogador @everyone <@999999999999999999>/);
    assert.match(text, /10\/09\/2026 por volta das 22h @here/);
    assert.match(text, /Descrição clara do ocorrido 🔥/);
    assert.match(text, /🔴 Aberto/);
    assert.match(text, /Aguardando atendimento/);
    assert.match(text, new RegExp(`<@&${INITIAL_TICKET_ROLE_IDS.denuncia}>`));
    assert.deepEqual(main.allowedMentions, {
      parse: [],
      users: ["223456789012345678"],
      roles: [INITIAL_TICKET_ROLE_IDS.denuncia],
    });

    assert.notEqual(main, evidence);
    assert.equal(evidence.flags, MessageFlags.IsComponentsV2);
    assert.equal(Object.hasOwn(evidence, "content"), false);
    assert.equal(Object.hasOwn(evidence, "embeds"), false);
    assert.deepEqual(evidence.allowedMentions, { parse: [] });
    const evidenceContainer = evidence.components[0].toJSON();
    const evidenceText = evidenceContainer.components
      .filter(({ type }) => type === ComponentType.TextDisplay)
      .map(({ content }) => content)
      .join("\n");
    const evidenceRow = evidenceContainer.components.find(
      ({ type }) => type === ComponentType.ActionRow,
    );
    assert.match(evidenceText, /## Envio de provas/);
    assert.equal(
      evidenceRow.components[0].custom_id,
      "denuncia_evidence:finalize:report-v2",
    );
    assert.equal(h.assignments[0].mainMessageId, "523456789012345678");
    assert.equal(h.assignments[0].requesterUserId, "223456789012345678");
    assert.equal(h.assignments[0].denunciaReportStatus, "OPEN");
    assert.equal(h.assignments[0].assignedRoleId, INITIAL_TICKET_ROLE_IDS.denuncia);
    assert.deepEqual(h.reports[0], {
      reportId: "report-v2",
      ticketChannelId: "423456789012345678",
      guildId: "123456789012345678",
      authorId: "223456789012345678",
      involved: `${formData.involved} @everyone <@999999999999999999>`,
      approximateDate: `${formData.occurredAt} @here`,
      description: `${formData.description} 🔥`,
    });
    assert.equal(h.assignments[0].requesterUserId, h.reports[0].authorId);
    assert.deepEqual(h.collectionMessages, [{
      reportId: "report-v2",
      channelId: "423456789012345678",
      messageId: "623456789012345678",
    }]);
    assert.deepEqual(h.bridgeCalls[0], {
      ticketType: "denuncia",
      reportId: "report-v2",
      guildId: "123456789012345678",
      ticketChannelId: "423456789012345678",
      authorId: "223456789012345678",
      authorDisplayName: "Denunciante Teste",
      involved: `${formData.involved} @everyone <@999999999999999999>`,
      approximateDate: `${formData.occurredAt} @here`,
      description: `${formData.description} 🔥`,
    });
    assert.deepEqual(h.events, [
      "channel:create",
      "main:send",
      "assignment:register",
      "report:register",
      "evidence:send",
      "evidence:persist-id",
      "reply",
      "bridge",
    ]);
  });
});

test("falha no envio da principal não persiste assignment/report nem chama bridge", async () => {
  await withDenunciaCategory(async () => {
    const h = creationHarness({ failMainSend: true });
    const originalError = console.error;
    console.error = () => {};
    try {
      await createTicket(
        h.interaction,
        "denuncia",
        formData,
        { skipInitialDefer: true, denunciaReportId: "report-send-failure" },
        h.dependencies,
      );
    } finally {
      console.error = originalError;
    }
    assert.equal(h.assignments.length, 0);
    assert.equal(h.reports.length, 0);
    assert.equal(h.collectionMessages.length, 0);
    assert.equal(h.bridgeCalls.length, 0);
    assert.deepEqual(h.events, ["channel:create", "main:send", "reply"]);
    assert.match(h.replies[0].content, /erro ao criar/i);
  });
});
