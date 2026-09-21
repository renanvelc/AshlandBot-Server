import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { ComponentType, MessageFlags } from "discord.js";
import { buildInitialDenunciaStatusFields } from "../dist/handlers/ticketHandler.js";
import { buildServiceStateEmbeds } from "../dist/handlers/serviceAssignmentHandler.js";
import {
  classifyDenunciaStatusTransition,
  createDenunciasStatusServer,
} from "../dist/services/denunciasStatusBridgeServer.js";
import { enqueueServiceAction } from "../dist/services/serviceActionQueue.js";

const secret = "segredo-de-teste";
const guildId = "123456789012345678";
const ticketChannelId = "223456789012345678";
const changedByUserId = "323456789012345678";
const reportId = "22a1e7b8-5dd8-4f98-834f-dbc94585771c";

function silentLogger() {
  const entries = [];
  return {
    entries,
    log(message, metadata) { entries.push({ level: "log", message, metadata }); },
    warn(message, metadata) { entries.push({ level: "warn", message, metadata }); },
    error(message, metadata) { entries.push({ level: "error", message, metadata }); },
  };
}

function embed(data) {
  return { ...structuredClone(data), toJSON: () => structuredClone(data) };
}

function createHarness(overrides = {}) {
  let storedStatus = overrides.reportStatus ?? "OPEN";
  let assignment = overrides.assignment === null
    ? undefined
    : {
        channelId: ticketChannelId,
        guildId,
        serviceKind: "ticket",
        ticketType: "denuncia",
        denunciaReportId: reportId,
        denunciaReportStatus: storedStatus,
        originalChannelName: "denuncia-teste",
        mainMessageId: "423456789012345678",
        assignedStaffId: null,
        assignedRoleId: "523456789012345678",
        assignedRoleOverwriteCreated: true,
        isClosing: false,
        createdAt: "2026-09-11T10:00:00.000Z",
        updatedAt: "2026-09-11T10:00:00.000Z",
        ...overrides.assignment,
      };
  const serviceComponents = [{
    type: ComponentType.ActionRow,
    components: [
      { type: ComponentType.Button, custom_id: "ticket_claim" },
      { type: ComponentType.Button, custom_id: "ticket_transfer" },
      { type: ComponentType.Button, custom_id: "ticket_close" },
    ],
  }];
  const editCalls = [];
  let isV2 = false;
  const message = {
    content: null,
    flags: { has: (flag) => flag === MessageFlags.IsComponentsV2 && isV2 },
    embeds: [
      embed({
        title: "Nova Denúncia",
        description: "Dados preservados",
        color: 0xed4245,
        fields: [
          { name: "Denunciante", value: "<@123>", inline: true },
          { name: "ID/nome dos envolvidos", value: "42 / Jogador", inline: false },
          { name: "Data e horário aproximados", value: "21/09/2026 às 20h", inline: false },
          { name: "Descrição clara do ocorrido", value: "Descrição estruturada", inline: false },
          { name: "Status", value: "Aberto", inline: true },
          { name: "Responsável", value: "Aguardando atendimento", inline: true },
          { name: "Área", value: "<@&523456789012345678>", inline: true },
        ],
      }),
    ],
    components: structuredClone(serviceComponents),
    async edit(options) {
      editCalls.push(options);
      if (overrides.failEdit || overrides.failEditAt === editCalls.length) {
        throw new Error("Discord indisponível");
      }
      if (options.flags === MessageFlags.IsComponentsV2) {
        this.content = null;
        this.embeds = [];
        this.components = options.components;
        isV2 = true;
      } else if (Array.isArray(options.embeds) && options.embeds.length === 0) {
        throw Object.assign(new Error("Cannot send an empty message"), {
          code: 50006,
          status: 400,
          rawError: { message: "Cannot send an empty message", code: 50006 },
        });
      } else {
        if (options.embeds) this.embeds = options.embeds.map((item) =>
          typeof item.toJSON === "function" ? embed(item.toJSON()) : embed(item));
        if (options.components) this.components = options.components;
      }
      return this;
    },
  };
  const report = {
    reportId,
    ticketChannelId,
    guildId,
    authorId: "123456789012345678",
    involved: "42 / Jogador",
    approximateDate: "21/09/2026 às 20h",
    description: "Descrição estruturada",
    evidenceState: "COLLECTING",
    evidenceCollectionMessageId: null,
    evidenceFinalizedAt: null,
    createdAt: "2026-09-11T10:00:00.000Z",
    updatedAt: "2026-09-11T10:00:00.000Z",
  };
  const statusWrites = [];
  const assignmentStore = {
    getByChannelId() {
      if (assignment) {
        assignment.denunciaReportStatus = storedStatus;
      }
      return assignment;
    },
    updateDenunciaReportStatus(_channelId, _reportId, status) {
      statusWrites.push(status);
      storedStatus = status;
      return true;
    },
  };
  const reportStore = {
    getReportById: () => report,
    getReportByChannelId: () => report,
    importLegacySnapshot: () => assert.fail("snapshot moderno não deve importar Embed"),
  };
  const fetchChannel = async () => overrides.channelMissing
    ? undefined
    : {
        id: ticketChannelId,
        guildId: overrides.channelGuildId ?? guildId,
        fetchMessage: async () => overrides.messageMissing ? undefined : message,
      };
  const logger = silentLogger();
  const server = createDenunciasStatusServer({
    guildId,
    secret,
    assignmentStore,
    reportStore,
    fetchChannel,
    serialize: overrides.serialize,
    logger,
  });

  return {
    server,
    message,
    editCalls,
    serviceComponents,
    statusWrites,
    logger,
    getStoredStatus: () => storedStatus,
    isV2: () => isV2,
    beginClosing() {
      assert.ok(assignment);
      assignment.isClosing = true;
    },
    cancelClosing() {
      assert.ok(assignment);
      assignment.isClosing = false;
    },
    removeAssignment() {
      assignment = undefined;
    },
  };
}

async function start(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Endereço de teste inválido");
  }
  return `http://127.0.0.1:${address.port}`;
}

function payload(status = "IN_ANALYSIS", overrides = {}) {
  return {
    reportId,
    ticketChannelId,
    status,
    changedByUserId,
    changedAt: "2026-09-11T15:30:00.000Z",
    ...overrides,
  };
}

async function post(baseUrl, body, requestSecret = secret) {
  return fetch(`${baseUrl}/internal/denuncias/status`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Bridge-Secret": requestSecret,
    },
    body: JSON.stringify(body),
  });
}

async function withHarness(overrides, action) {
  const harness = createHarness(overrides);
  const baseUrl = await start(harness.server);
  try {
    await action(harness, baseUrl);
  } finally {
    await new Promise((resolve) => harness.server.close(resolve));
  }
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("denúncia nova nasce com Status 🔴 Aberto", () => {
  assert.deepEqual(buildInitialDenunciaStatusFields("denuncia"), [
    { name: "Status", value: "🔴 Aberto", inline: true },
  ]);
});

test("ticket comum não recebe status de denúncia", () => {
  assert.deepEqual(buildInitialDenunciaStatusFields("suporte"), []);
});

test("matriz monotônica aceita avanços e trata iguais/stale como sucesso", async () => {
  const cases = [
    ["OPEN", "OPEN", "already_updated", "OPEN"],
    ["OPEN", "IN_ANALYSIS", "updated", "IN_ANALYSIS"],
    ["OPEN", "COMPLETED", "updated", "COMPLETED"],
    ["IN_ANALYSIS", "OPEN", "already_updated", "IN_ANALYSIS"],
    ["IN_ANALYSIS", "IN_ANALYSIS", "already_updated", "IN_ANALYSIS"],
    ["IN_ANALYSIS", "COMPLETED", "updated", "COMPLETED"],
    ["COMPLETED", "OPEN", "already_updated", "COMPLETED"],
    ["COMPLETED", "IN_ANALYSIS", "already_updated", "COMPLETED"],
    ["COMPLETED", "COMPLETED", "already_updated", "COMPLETED"],
  ];

  for (const [current, received, responseStatus, finalStatus] of cases) {
    await withHarness(
      { reportStatus: current },
      async ({ getStoredStatus, isV2 }, baseUrl) => {
        const response = await post(baseUrl, payload(received));
        assert.equal(response.status, 200, `${current} + ${received}`);
        assert.equal((await response.json()).status, responseStatus);
        assert.equal(getStoredStatus(), finalStatus);
        assert.equal(isV2(), true);
      },
    );
  }
});

test("classificador implementa OPEN < IN_ANALYSIS < COMPLETED", () => {
  assert.equal(classifyDenunciaStatusTransition("OPEN", "OPEN"), "same");
  assert.equal(classifyDenunciaStatusTransition("OPEN", "COMPLETED"), "advance");
  assert.equal(classifyDenunciaStatusTransition("IN_ANALYSIS", "OPEN"), "stale");
  assert.equal(classifyDenunciaStatusTransition("COMPLETED", "IN_ANALYSIS"), "stale");
});

test("callback repetido reconstrói a apresentação para permitir reparo", async () => {
  await withHarness(
    { reportStatus: "IN_ANALYSIS" },
    async ({ editCalls, statusWrites }, baseUrl) => {
      const response = await post(baseUrl, payload("IN_ANALYSIS"));
      assert.equal((await response.json()).status, "already_updated");
      assert.equal(statusWrites.length, 0);
      assert.equal(editCalls.length, 1);
      assert.equal(editCalls[0].flags, MessageFlags.IsComponentsV2);
    },
  );
});

test("segredo incorreto retorna 401", async () => {
  await withHarness({}, async ({ editCalls }, baseUrl) => {
    const response = await post(baseUrl, payload(), "incorreto");
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { status: "unauthorized" });
    assert.equal(editCalls.length, 0);
  });
});

test("payload inválido ou com campo desconhecido retorna 400", async () => {
  await withHarness({}, async ({ editCalls }, baseUrl) => {
    const response = await post(baseUrl, payload("INVALID", { campoExtra: true }));
    assert.equal(response.status, 400);
    assert.equal(editCalls.length, 0);
  });
});

test("ticket inexistente retorna 404", async () => {
  await withHarness({ assignment: null }, async ({ editCalls }, baseUrl) => {
    const response = await post(baseUrl, payload());
    assert.equal(response.status, 404);
    assert.equal(editCalls.length, 0);
  });
});

test("ticket registrado que não é denúncia é rejeitado", async () => {
  await withHarness(
    { assignment: { ticketType: "suporte", denunciaReportId: null, denunciaReportStatus: null } },
    async ({ editCalls }, baseUrl) => {
      const response = await post(baseUrl, payload());
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { status: "not_denuncia" });
      assert.equal(editCalls.length, 0);
    },
  );
});

test("callback converte a mesma mensagem V1 moderna para payload V2 completo", async () => {
  await withHarness({}, async ({ message, editCalls, isV2 }, baseUrl) => {
    const response = await post(baseUrl, payload("IN_ANALYSIS"));
    assert.equal(response.status, 200);
    assert.equal(editCalls.length, 1);
    assert.equal(editCalls[0].content, null);
    assert.deepEqual(editCalls[0].embeds, []);
    assert.equal(editCalls[0].flags, MessageFlags.IsComponentsV2);
    assert.equal(isV2(), true);
    assert.equal(message.embeds.length, 0);
    const container = message.components[0].toJSON();
    const text = container.components
      .filter(({ type }) => type === ComponentType.TextDisplay)
      .map(({ content }) => content)
      .join("\n");
    assert.match(text, /🟡 Em análise/);
    assert.match(text, /42 \/ Jogador/);
  });
});

function rebuiltStatus(status, displayedStatus) {
  const message = {
    embeds: [embed({
      title: "Nova Denúncia",
      fields: [
        { name: "Status", value: "🔴 Aberto", inline: true },
        { name: "Responsável", value: "Aguardando atendimento", inline: true },
        { name: "Área", value: "Geral", inline: true },
      ],
    })],
  };
  const assignment = {
    ticketType: "denuncia",
    denunciaReportStatus: status,
    assignedStaffId: "623456789012345678",
    assignedRoleId: "523456789012345678",
  };
  const rebuilt = buildServiceStateEmbeds(message, assignment).map((item) => item.toJSON());
  assert.equal(rebuilt[0].fields.find(({ name }) => name === "Status").value, displayedStatus);
  return rebuilt;
}

test("assumir denúncia IN_ANALYSIS preserva 🟡 Em análise", () => {
  rebuiltStatus("IN_ANALYSIS", "🟡 Em análise");
});

test("encaminhar denúncia IN_ANALYSIS preserva 🟡 Em análise", () => {
  rebuiltStatus("IN_ANALYSIS", "🟡 Em análise");
});

test("assumir denúncia COMPLETED preserva 🟢 Concluso", () => {
  rebuiltStatus("COMPLETED", "🟢 Concluso");
});

test("encaminhar denúncia COMPLETED preserva 🟢 Concluso", () => {
  rebuiltStatus("COMPLETED", "🟢 Concluso");
});

test("reconstruir ticket que não é denúncia não adiciona Status", () => {
  const message = {
    embeds: [embed({
      title: "Suporte",
      fields: [
        { name: "Responsável", value: "Aguardando atendimento", inline: true },
        { name: "Área", value: "Geral", inline: true },
      ],
    })],
  };
  const assignment = {
    ticketType: "suporte",
    denunciaReportStatus: null,
    assignedStaffId: "623456789012345678",
    assignedRoleId: null,
  };
  const [rebuilt] = buildServiceStateEmbeds(message, assignment).map((item) => item.toJSON());
  assert.equal(rebuilt.fields.some(({ name }) => name === "Status"), false);
});

test("erro do endpoint retorna 500 e o listener continua atendendo", async () => {
  await withHarness({ failEdit: true }, async ({ getStoredStatus }, baseUrl) => {
    const first = await post(baseUrl, payload("IN_ANALYSIS"));
    const second = await post(baseUrl, payload("COMPLETED"));
    assert.equal(first.status, 500);
    assert.deepEqual(await first.json(), { status: "internal_error" });
    assert.equal(second.status, 500);
    assert.equal(getStoredStatus(), "OPEN");
  });
});

test("falha na conversão atômica reverte status, registra estágio e retry repara", async () => {
  await withHarness(
    { failEditAt: 1 },
    async ({ getStoredStatus, isV2, editCalls, logger }, baseUrl) => {
      const failed = await post(baseUrl, payload("IN_ANALYSIS"));
      assert.equal(failed.status, 500);
      assert.equal(getStoredStatus(), "OPEN");
      assert.equal(isV2(), false);
      assert.equal(editCalls.length, 1);
      const refreshLog = logger.entries.find(
        ({ message }) => message === "[DENUNCIA-REFRESH] falha",
      );
      assert.equal(refreshLog.metadata.operation, "status");
      assert.equal(refreshLog.metadata.stage, "clear_v1");
      assert.equal(refreshLog.metadata.channelId, ticketChannelId);
      assert.equal(refreshLog.metadata.reportId, reportId);
      assert.equal(refreshLog.metadata.mainMessageId, "423456789012345678");

      const retried = await post(baseUrl, payload("IN_ANALYSIS"));
      assert.equal(retried.status, 200);
      assert.equal((await retried.json()).status, "updated");
      assert.equal(getStoredStatus(), "IN_ANALYSIS");
      assert.equal(isV2(), true);
    },
  );
});

test("mensagem ausente reverte avanço", async () => {
  await withHarness(
    { messageMissing: true },
    async ({ getStoredStatus }, baseUrl) => {
      const response = await post(baseUrl, payload("IN_ANALYSIS"));
      assert.equal(response.status, 404);
      assert.equal(getStoredStatus(), "OPEN");
    },
  );
});

test("avanço durante fechamento falho recebe retryable e é aplicado no retry", async () => {
  for (const [receivedStatus, expectedLabel] of [
    ["IN_ANALYSIS", "🟡 Em análise"],
    ["COMPLETED", "🟢 Concluso"],
  ]) {
    await withHarness(
      {},
      async (harness, baseUrl) => {
        const reservationStarted = deferred();
        const releaseReservation = deferred();
        const closeReservation = enqueueServiceAction(ticketChannelId, async () => {
          harness.beginClosing();
          reservationStarted.resolve();
          await releaseReservation.promise;
        });
        await reservationStarted.promise;

        const blockedRequest = post(baseUrl, payload(receivedStatus));
        releaseReservation.resolve();
        await closeReservation;
        const blocked = await blockedRequest;
        assert.equal(blocked.status, 500);
        assert.deepEqual(await blocked.json(), { status: "internal_error" });
        assert.equal(harness.getStoredStatus(), "OPEN");
        assert.equal(harness.statusWrites.length, 0);
        assert.equal(harness.editCalls.length, 0);

        await enqueueServiceAction(ticketChannelId, () => harness.cancelClosing());

        const retried = await post(baseUrl, payload(receivedStatus));
        assert.equal(retried.status, 200);
        assert.equal((await retried.json()).status, "updated");
        assert.equal(harness.getStoredStatus(), receivedStatus);
        assert.equal(harness.statusWrites.length, 1);
        assert.equal(harness.editCalls.length, 1);
        assert.equal(harness.isV2(), true);
        const text = harness.message.components[0].toJSON().components
          .filter(({ type }) => type === ComponentType.TextDisplay)
          .map(({ content }) => content)
          .join("\n");
        assert.match(text, new RegExp(expectedLabel));
      },
    );
  }
});

test("avanço durante fechamento concluído recebe retryable e retry encontra ticket removido", async () => {
  await withHarness(
    {},
    async (harness, baseUrl) => {
      harness.beginClosing();
      const blocked = await post(baseUrl, payload("IN_ANALYSIS"));
      assert.equal(blocked.status, 500);
      assert.deepEqual(await blocked.json(), { status: "internal_error" });

      harness.removeAssignment();

      const retried = await post(baseUrl, payload("IN_ANALYSIS"));
      assert.equal(retried.status, 404);
      assert.deepEqual(await retried.json(), { status: "not_found" });
      assert.equal(harness.statusWrites.length, 0);
      assert.equal(harness.editCalls.length, 0);
    },
  );
});

test("mesmo status e stale durante fechamento permanecem idempotentes", async () => {
  for (const [currentStatus, receivedStatus] of [
    ["OPEN", "OPEN"],
    ["COMPLETED", "IN_ANALYSIS"],
  ]) {
    await withHarness(
      { reportStatus: currentStatus, assignment: { isClosing: true } },
      async ({ editCalls, statusWrites, getStoredStatus }, baseUrl) => {
        const response = await post(baseUrl, payload(receivedStatus));
        assert.equal(response.status, 200);
        assert.equal((await response.json()).status, "already_updated");
        assert.equal(getStoredStatus(), currentStatus);
        assert.equal(editCalls.length, 0);
        assert.equal(statusWrites.length, 0);
      },
    );
  }
});

test("reportId ou guild incompatível não pode modificar o ticket", async () => {
  await withHarness({}, async ({ editCalls }, baseUrl) => {
    const wrongReport = await post(
      baseUrl,
      payload("IN_ANALYSIS", { reportId: "32a1e7b8-5dd8-4f98-834f-dbc94585771c" }),
    );
    assert.equal(wrongReport.status, 409);
    assert.equal(editCalls.length, 0);
  });
});
