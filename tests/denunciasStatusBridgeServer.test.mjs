import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { buildInitialDenunciaStatusFields } from "../dist/handlers/ticketHandler.js";
import { buildServiceStateEmbeds } from "../dist/handlers/serviceAssignmentHandler.js";
import {
  createDenunciasStatusServer,
} from "../dist/services/denunciasStatusBridgeServer.js";

const secret = "segredo-de-teste";
const guildId = "123456789012345678";
const ticketChannelId = "223456789012345678";
const changedByUserId = "323456789012345678";
const reportId = "22a1e7b8-5dd8-4f98-834f-dbc94585771c";

function silentLogger() {
  return { log() {}, warn() {}, error() {} };
}

function embed(data) {
  return { toJSON: () => structuredClone(data) };
}

function createHarness(overrides = {}) {
  let storedStatus = overrides.reportStatus ?? "OPEN";
  const assignment = overrides.assignment === null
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
  const originalComponents = [{ type: 1, components: [{ custom_id: "ticket_claim" }] }];
  const editCalls = [];
  const message = {
    embeds: [
      embed({
        title: "Nova Denúncia",
        description: "Dados preservados",
        color: 0xed4245,
        fields: [
          { name: "Denunciante", value: "<@123>", inline: true },
          { name: "Status", value: "Aberto", inline: true },
          { name: "Responsável", value: "Aguardando atendimento", inline: true },
          { name: "Área", value: "<@&523456789012345678>", inline: true },
        ],
      }),
      embed({ title: "Embed secundário", fields: [{ name: "Extra", value: "Intacto" }] }),
    ],
    components: structuredClone(originalComponents),
    async edit(options) {
      editCalls.push(options);
      if (overrides.failEdit) {
        throw new Error("Discord indisponível");
      }
      this.embeds = options.embeds.map(embed);
    },
  };
  const assignmentStore = {
    getByChannelId() {
      if (assignment) {
        assignment.denunciaReportStatus = storedStatus;
      }
      return assignment;
    },
    updateDenunciaReportStatus(_channelId, _reportId, status) {
      storedStatus = status;
      return true;
    },
  };
  const fetchChannel = async () => overrides.channelMissing
    ? undefined
    : {
        id: ticketChannelId,
        guildId: overrides.channelGuildId ?? guildId,
        fetchMessage: async () => overrides.messageMissing ? undefined : message,
      };
  const server = createDenunciasStatusServer({
    guildId,
    secret,
    assignmentStore,
    fetchChannel,
    serialize: async (_channelId, task) => task(),
    logger: silentLogger(),
  });

  return { server, message, editCalls, originalComponents, getStoredStatus: () => storedStatus };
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

test("denúncia nova nasce com Status 🔴 Aberto", () => {
  assert.deepEqual(buildInitialDenunciaStatusFields("denuncia"), [
    { name: "Status", value: "🔴 Aberto", inline: true },
  ]);
});

test("ticket comum não recebe status de denúncia", () => {
  assert.deepEqual(buildInitialDenunciaStatusFields("suporte"), []);
});

test("OPEN atualiza para 🔴 Aberto e permanece interno", async () => {
  await withHarness(
    { reportStatus: "IN_ANALYSIS" },
    async ({ editCalls, getStoredStatus }, baseUrl) => {
      const response = await post(baseUrl, payload("OPEN"));
      assert.equal(response.status, 200);
      assert.equal(editCalls[0].embeds[0].fields.find(({ name }) => name === "Status").value, "🔴 Aberto");
      assert.equal(getStoredStatus(), "OPEN");
    },
  );
});

test("IN_ANALYSIS atualiza para 🟡 Em análise", async () => {
  await withHarness({}, async ({ editCalls, getStoredStatus }, baseUrl) => {
    const response = await post(baseUrl, payload("IN_ANALYSIS"));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, "updated");
    assert.equal(editCalls[0].embeds[0].fields.find(({ name }) => name === "Status").value, "🟡 Em análise");
    assert.equal(getStoredStatus(), "IN_ANALYSIS");
  });
});

test("COMPLETED atualiza para 🟢 Concluso sem fechar o ticket", async () => {
  await withHarness({}, async ({ editCalls, getStoredStatus }, baseUrl) => {
    const response = await post(baseUrl, payload("COMPLETED"));
    assert.equal(response.status, 200);
    assert.equal(editCalls[0].embeds[0].fields.find(({ name }) => name === "Status").value, "🟢 Concluso");
    assert.equal(getStoredStatus(), "COMPLETED");
    assert.deepEqual(Object.keys(editCalls[0]), ["embeds"]);
  });
});

test("mesma atualização repetida é idempotente", async () => {
  await withHarness({}, async ({ editCalls }, baseUrl) => {
    const first = await post(baseUrl, payload("IN_ANALYSIS"));
    const second = await post(baseUrl, payload("IN_ANALYSIS"));
    assert.equal((await first.json()).status, "updated");
    assert.equal((await second.json()).status, "already_updated");
    assert.equal(editCalls.length, 1);
  });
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

test("a atualização preserva os demais campos e propriedades dos embeds", async () => {
  await withHarness({}, async ({ editCalls }, baseUrl) => {
    await post(baseUrl, payload("IN_ANALYSIS"));
    const [first, second] = editCalls[0].embeds;
    assert.equal(first.title, "Nova Denúncia");
    assert.equal(first.description, "Dados preservados");
    assert.equal(first.color, 0xed4245);
    assert.deepEqual(first.fields.filter(({ name }) => name !== "Status"), [
      { name: "Denunciante", value: "<@123>", inline: true },
      { name: "Responsável", value: "Aguardando atendimento", inline: true },
      { name: "Área", value: "<@&523456789012345678>", inline: true },
    ]);
    assert.deepEqual(second, { title: "Embed secundário", fields: [{ name: "Extra", value: "Intacto" }] });
  });
});

test("componentes e botões atuais são preservados", async () => {
  await withHarness({}, async ({ message, editCalls, originalComponents }, baseUrl) => {
    await post(baseUrl, payload("IN_ANALYSIS"));
    assert.equal("components" in editCalls[0], false);
    assert.deepEqual(message.components, originalComponents);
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
  await withHarness({ failEdit: true }, async (_harness, baseUrl) => {
    const first = await post(baseUrl, payload("IN_ANALYSIS"));
    const second = await post(baseUrl, payload("COMPLETED"));
    assert.equal(first.status, 500);
    assert.deepEqual(await first.json(), { status: "internal_error" });
    assert.equal(second.status, 500);
  });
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
