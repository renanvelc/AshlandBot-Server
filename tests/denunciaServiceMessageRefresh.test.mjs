import assert from "node:assert/strict";
import test from "node:test";
import {
  ActionRow,
  ComponentType,
  EmbedBuilder,
  MessageFlags,
  MessageFlagsBitField,
} from "discord.js";
import {
  DenunciaServiceRefreshError,
  claimDenunciaServiceAndRefreshLocked,
  denunciaServiceRefreshErrorMetadata,
  detectDenunciaServiceMessageKind,
  refreshDenunciaServiceMessageLocked,
  routeDenunciaServiceAndRefreshLocked,
} from "../dist/services/denunciaServiceMessageRefresh.js";
import {
  buildInitialDenunciaDataFields,
  buildInitialDenunciaStatusFields,
} from "../dist/handlers/ticketHandler.js";
import {
  buildServiceActionRow,
  buildServiceStateFields,
} from "../dist/utils/serviceLegacyView.js";
import { updateDenunciaTicketStatus } from "../dist/services/denunciasStatusBridgeServer.js";
import { enqueueServiceAction } from "../dist/services/serviceActionQueue.js";
import { buildDenunciaServiceMessage } from "../dist/utils/denunciaServiceView.js";

const CHANNEL_ID = "channel-refresh";
const GUILD_ID = "guild-refresh";
const REPORT_ID = "report-refresh";
const MAIN_MESSAGE_ID = "message-refresh";

const immutableData = {
  involved: "42 / Jogador",
  approximateDate: "21/09/2026 às 20h",
  description: "Descrição estruturada da denúncia.",
};

function assignment(overrides = {}) {
  return {
    channelId: CHANNEL_ID,
    guildId: GUILD_ID,
    serviceKind: "ticket",
    ticketType: "denuncia",
    denunciaReportId: REPORT_ID,
    denunciaReportStatus: "OPEN",
    originalChannelName: "denuncia-refresh",
    mainMessageId: MAIN_MESSAGE_ID,
    assignedStaffId: null,
    assignedRoleId: "role-original",
    assignedRoleOverwriteCreated: true,
    isClosing: false,
    createdAt: "2026-09-21T00:00:00.000Z",
    updatedAt: "2026-09-21T00:00:00.000Z",
    ...overrides,
  };
}

function report(overrides = {}) {
  return {
    reportId: REPORT_ID,
    ticketChannelId: CHANNEL_ID,
    guildId: GUILD_ID,
    authorId: "author-refresh",
    ...immutableData,
    evidenceState: "COLLECTING",
    evidenceCollectionMessageId: null,
    evidenceFinalizedAt: null,
    createdAt: "2026-09-21T00:00:00.000Z",
    updatedAt: "2026-09-21T00:00:00.000Z",
    ...overrides,
  };
}

function legacyEmbed(overrides = {}) {
  const data = {
    title: "Nova Denúncia",
    fields: [
      { name: "Denunciante", value: "<@autor-visual>" },
      { name: "ID/nome dos envolvidos", value: immutableData.involved },
      { name: "Data e horário aproximados", value: immutableData.approximateDate },
      { name: "Descrição clara do ocorrido", value: immutableData.description },
      { name: "Status", value: "🔴 Aberto" },
      { name: "Responsável", value: "Aguardando atendimento" },
      { name: "Área", value: "Geral" },
    ],
    ...overrides,
  };
  return { ...data, toJSON: () => structuredClone(data) };
}

function legacyComponents() {
  return [{
    type: ComponentType.ActionRow,
    components: [
      { type: ComponentType.Button, custom_id: "ticket_claim" },
      { type: ComponentType.Button, custom_id: "ticket_transfer" },
      { type: ComponentType.Button, custom_id: "ticket_close" },
    ],
  }];
}

function realisticCreatedV1() {
  const embedData = new EmbedBuilder()
    .setTitle("Nova Denúncia")
    .setDescription("A denúncia foi registrada e será analisada pela equipe responsável.")
    .addFields(
      { name: "Denunciante", value: "<@323456789012345678>", inline: true },
      ...buildInitialDenunciaDataFields({
        reason: immutableData.involved,
        date: immutableData.approximateDate,
        description: immutableData.description,
      }),
      ...buildInitialDenunciaStatusFields("denuncia"),
      ...buildServiceStateFields(null, "523456789012345678"),
    )
    .setColor(0xed4245)
    .setFooter({ text: "Ashland Roleplay • Todos os direitos reservados" })
    .setTimestamp(new Date("2026-09-21T00:00:00.000Z"))
    .toJSON();
  const row = new ActionRow(buildServiceActionRow("ticket", false).toJSON());
  return {
    embed: { ...embedData, toJSON: () => structuredClone(embedData) },
    components: [row],
    flags: new MessageFlagsBitField(0),
  };
}

function messageFixture(kind = "v1", options = {}) {
  let v2 = kind === "v2";
  const editCalls = [];
  const realistic = options.realisticV1 ? realisticCreatedV1() : undefined;
  const message = {
    id: MAIN_MESSAGE_ID,
    content: kind === "unexpected" ? "conteúdo inesperado" : null,
    flags: realistic?.flags ?? { has: (flag) => flag === MessageFlags.IsComponentsV2 && v2 },
    embeds: kind === "v1"
      ? [realistic?.embed ?? legacyEmbed(options.embedOverrides)]
      : [],
    components: kind === "v1"
      ? realistic?.components ?? legacyComponents()
      : kind === "v2"
        ? options.v2Components ?? []
        : [],
    async edit(payload) {
      editCalls.push(payload);
      if (options.failEditAt === editCalls.length) {
        throw options.failError ?? new Error("falha de edição controlada");
      }
      if (
        Array.isArray(payload.embeds) && payload.embeds.length === 0 &&
        Array.isArray(payload.components) && payload.components.length === 0 &&
        payload.flags !== MessageFlags.IsComponentsV2
      ) {
        const error = new Error("Cannot send an empty message");
        error.code = 50006;
        error.status = 400;
        error.rawError = { message: error.message, code: error.code };
        throw error;
      }
      if (payload.flags === MessageFlags.IsComponentsV2) {
        this.content = null;
        this.embeds = [];
        this.components = payload.components;
        this.flags = { has: (flag) => flag === MessageFlags.IsComponentsV2 };
        v2 = true;
        return this;
      }
      if (Array.isArray(payload.embeds) && payload.embeds.length === 0) {
        this.content = null;
        this.embeds = [];
        this.components = [];
        v2 = false;
        return this;
      }
      if (payload.embeds) {
        this.embeds = payload.embeds.map((item) => {
          const data = typeof item.toJSON === "function" ? item.toJSON() : item;
          return { ...data, toJSON: () => structuredClone(data) };
        });
      }
      if (payload.components) this.components = payload.components;
      return this;
    },
  };
  return { message, editCalls, isV2: () => v2 };
}

function harness({
  assignmentValue = assignment(),
  reportValue = report(),
  messageKind = "v1",
  messageOptions = {},
  fetchMissing = false,
} = {}) {
  let currentAssignment = assignmentValue;
  let currentReport = reportValue;
  const fixture = messageFixture(messageKind, messageOptions);
  const fetchCalls = [];
  const assignmentStore = {
    getByChannelId: () => currentAssignment,
    claim(_channelId, staffUserId, expectedRoleId) {
      if (
        currentAssignment.assignedStaffId !== null ||
        currentAssignment.assignedRoleId !== expectedRoleId ||
        currentAssignment.isClosing
      ) {
        return { assignment: currentAssignment, changed: false };
      }
      currentAssignment = { ...currentAssignment, assignedStaffId: staffUserId };
      return { assignment: currentAssignment, changed: true };
    },
    routeToRole(_channelId, currentStaffUserId, roleId) {
      const previousRoleId = currentAssignment.assignedRoleId;
      const previousRoleOverwriteCreated = currentAssignment.assignedRoleOverwriteCreated;
      if (
        currentAssignment.assignedStaffId !== currentStaffUserId ||
        currentAssignment.isClosing
      ) {
        return {
          assignment: currentAssignment,
          changed: false,
          previousRoleId,
          previousRoleOverwriteCreated,
        };
      }
      currentAssignment = {
        ...currentAssignment,
        assignedStaffId: null,
        assignedRoleId: roleId,
      };
      return {
        assignment: currentAssignment,
        changed: true,
        previousRoleId,
        previousRoleOverwriteCreated,
      };
    },
    updateDenunciaReportStatus(_channelId, _reportId, status) {
      currentAssignment = { ...currentAssignment, denunciaReportStatus: status };
      return true;
    },
  };
  const reportStore = {
    getReportById: () => currentReport,
    getReportByChannelId: () => currentReport,
    importLegacySnapshot(input) {
      if (
        currentReport.involved !== null ||
        currentReport.approximateDate !== null ||
        currentReport.description !== null
      ) {
        return { kind: "conflict", reason: "partial_snapshot", report: currentReport };
      }
      currentReport = { ...currentReport, ...input };
      return { kind: "imported", report: currentReport };
    },
  };
  const dependencies = {
    assignmentStore,
    reportStore,
    async fetchMessage(guildId, channelId, messageId) {
      fetchCalls.push([guildId, channelId, messageId]);
      return fetchMissing ? undefined : fixture.message;
    },
  };
  return {
    ...fixture,
    dependencies,
    assignmentStore,
    reportStore,
    fetchCalls,
    getAssignment: () => currentAssignment,
    setAssignment: (next) => { currentAssignment = next; },
    getReport: () => currentReport,
  };
}

function serializedText(message) {
  return message.components[0].toJSON().components
    .filter(({ type }) => type === ComponentType.TextDisplay)
    .map(({ content }) => content)
    .join("\n");
}

function serializedCustomIds(message) {
  const collect = (component) => {
    const data = typeof component?.toJSON === "function" ? component.toJSON() : component;
    return [
      ...(typeof data?.custom_id === "string" ? [data.custom_id] : []),
      ...(data?.components ?? []).flatMap(collect),
    ];
  };
  return message.components.flatMap(collect);
}

test("detector aceita painéis de denúncia antigos e novos com cinco botões", () => {
  const legacyV1 = messageFixture("v1").message;
  assert.equal(detectDenunciaServiceMessageKind(legacyV1), "v1");

  const currentPayload = buildDenunciaServiceMessage({
    authorId: "author-refresh",
    ...immutableData,
    reportStatus: "OPEN",
    assignedStaffId: null,
    assignedRoleId: "role-original",
  });
  const currentV2 = messageFixture("v2", {
    v2Components: currentPayload.components,
  }).message;
  assert.equal(detectDenunciaServiceMessageKind(currentV2), "v2");

  const legacyV2Components = currentPayload.components.map((component) => component.toJSON());
  const actionRow = legacyV2Components[0].components.find(
    ({ type }) => type === ComponentType.ActionRow,
  );
  actionRow.components = actionRow.components.filter(
    ({ custom_id }) => !["ticket_notify", "ticket_add_player"].includes(custom_id),
  );
  const legacyV2 = messageFixture("v2", {
    v2Components: legacyV2Components,
  }).message;
  assert.equal(detectDenunciaServiceMessageKind(legacyV2), "v2");
});

test("snapshot moderno converte V1 para V2 preservando mainMessageId", async () => {
  const h = harness();
  const result = await refreshDenunciaServiceMessageLocked(CHANNEL_ID, h.dependencies);

  assert.deepEqual(result, { kind: "updated_v2", converted: true });
  assert.equal(h.message.id, MAIN_MESSAGE_ID);
  assert.equal(h.editCalls.length, 1);
  assert.equal(h.editCalls[0].flags, MessageFlags.IsComponentsV2);
  assert.equal(h.editCalls[0].content, null);
  assert.deepEqual(h.editCalls[0].embeds, []);
  assert.equal(detectDenunciaServiceMessageKind(h.message), "v2");
  assert.deepEqual(serializedCustomIds(h.message), [
    "ticket_claim",
    "ticket_transfer",
    "ticket_notify",
    "ticket_add_player",
    "ticket_close",
  ]);
  assert.match(serializedText(h.message), /🔴 Aberto/);
  assert.match(serializedText(h.message), /role-original/);
});

test("mensagem V2 existente recebe substituição completa sem nova limpeza", async () => {
  const first = harness();
  await refreshDenunciaServiceMessageLocked(CHANNEL_ID, first.dependencies);
  first.editCalls.length = 0;
  first.setAssignment(assignment({
    denunciaReportStatus: "IN_ANALYSIS",
    assignedStaffId: "staff-new",
  }));

  const result = await refreshDenunciaServiceMessageLocked(CHANNEL_ID, first.dependencies);
  assert.deepEqual(result, { kind: "updated_v2", converted: false });
  assert.equal(first.editCalls.length, 1);
  assert.equal(first.editCalls[0].flags, MessageFlags.IsComponentsV2);
  assert.match(serializedText(first.message), /🟡 Em análise/);
  assert.match(serializedText(first.message), /staff-new/);
  assert.match(serializedText(first.message), /role-original/);
});

test("legado recuperável importa, relê SQLite e converte", async () => {
  const h = harness({
    reportValue: report({ involved: null, approximateDate: null, description: null }),
  });
  const result = await refreshDenunciaServiceMessageLocked(CHANNEL_ID, h.dependencies);

  assert.equal(result.kind, "updated_v2");
  assert.deepEqual(
    {
      involved: h.getReport().involved,
      approximateDate: h.getReport().approximateDate,
      description: h.getReport().description,
    },
    immutableData,
  );
  assert.match(serializedText(h.message), new RegExp(immutableData.description));
});

test("legado não recuperável permanece V1 e recebe estado oficial", async () => {
  const fields = legacyEmbed().fields.filter(
    ({ name }) => name !== "Descrição clara do ocorrido",
  );
  const h = harness({
    assignmentValue: assignment({
      denunciaReportStatus: "COMPLETED",
      assignedStaffId: "staff-fallback",
      assignedRoleId: "role-fallback",
    }),
    reportValue: report({ involved: null, approximateDate: null, description: null }),
    messageOptions: { embedOverrides: { fields } },
  });
  const result = await refreshDenunciaServiceMessageLocked(CHANNEL_ID, h.dependencies);

  assert.deepEqual(result, { kind: "updated_v1_fallback" });
  assert.equal(h.editCalls.length, 1);
  assert.equal(h.editCalls[0].flags, undefined);
  const fieldsAfter = h.editCalls[0].embeds[0].toJSON().fields;
  assert.equal(fieldsAfter.find(({ name }) => name === "Status").value, "🟢 Concluso");
  assert.equal(fieldsAfter.find(({ name }) => name === "Responsável").value, "<@staff-fallback>");
  assert.equal(fieldsAfter.find(({ name }) => name === "Área").value, "<@&role-fallback>");
  assert.deepEqual(serializedCustomIds(h.message), [
    "ticket_claim",
    "ticket_transfer",
    "ticket_notify",
    "ticket_add_player",
    "ticket_close",
  ]);
});

test("falha na conversão atômica preserva V1 e retry converte", async () => {
  const h = harness({ messageOptions: { failEditAt: 1 } });
  const error = await capturedRefreshError(
    refreshDenunciaServiceMessageLocked(CHANNEL_ID, h.dependencies),
    "clear_v1",
  );
  assert.equal(detectDenunciaServiceMessageKind(h.message), "v1");

  const repaired = await refreshDenunciaServiceMessageLocked(CHANNEL_ID, h.dependencies);
  assert.deepEqual(repaired, { kind: "updated_v2", converted: true });
  assert.equal(detectDenunciaServiceMessageKind(h.message), "v2");
});

test("mensagem inesperada não é limpa nem editada", async () => {
  const h = harness({ messageKind: "unexpected" });
  const error = await capturedRefreshError(
    refreshDenunciaServiceMessageLocked(CHANNEL_ID, h.dependencies),
    "detection",
  );
  assert.equal(h.editCalls.length, 0);
  assert.equal(h.message.content, "conteúdo inesperado");
});

test("fetch ausente e fechamento não editam a mensagem", async () => {
  const missing = harness({ fetchMissing: true });
  assert.deepEqual(
    await refreshDenunciaServiceMessageLocked(CHANNEL_ID, missing.dependencies),
    { kind: "not_found", resource: "message" },
  );
  assert.equal(missing.editCalls.length, 0);

  const closing = harness({ assignmentValue: assignment({ isClosing: true }) });
  assert.deepEqual(
    await refreshDenunciaServiceMessageLocked(CHANNEL_ID, closing.dependencies),
    { kind: "skipped_closing" },
  );
  assert.equal(closing.fetchCalls.length, 0);
  assert.equal(closing.editCalls.length, 0);
});

test("claim com payload V1 real de createTicket converte em uma edição válida", async () => {
  const h = harness({
    assignmentValue: assignment({ assignedRoleId: "523456789012345678" }),
    reportValue: report({ authorId: "323456789012345678" }),
    messageOptions: { realisticV1: true },
  });
  assert.equal(detectDenunciaServiceMessageKind(h.message), "v1");

  const result = await claimDenunciaServiceAndRefreshLocked(
    CHANNEL_ID,
    "489251481971589120",
    "523456789012345678",
    h.dependencies,
  );

  assert.equal(result.changed, true);
  assert.equal(result.refresh.kind, "updated_v2");
  assert.equal(result.refreshError, undefined);
  assert.equal(h.editCalls.length, 1);
  assert.equal(h.editCalls[0].flags, MessageFlags.IsComponentsV2);
  assert.equal(h.editCalls[0].content, null);
  assert.deepEqual(h.editCalls[0].embeds, []);
  assert.equal(h.editCalls[0].components[0].toJSON().type, ComponentType.Container);
  assert.equal(h.message.id, MAIN_MESSAGE_ID);
});

async function capturedRefreshError(promise, expectedStage) {
  let error;
  await assert.rejects(promise, (candidate) => {
    assert.ok(candidate instanceof DenunciaServiceRefreshError);
    error = candidate;
    return true;
  });
  assert.equal(error.context.stage, expectedStage);
  assert.ok(error.originalError);
  return error;
}

test("falhas de snapshot, fetch e detecção preservam estágio e causa", async () => {
  const snapshot = harness();
  const snapshotCause = new Error("SQLite indisponível");
  snapshot.dependencies.reportStore.getReportById = () => { throw snapshotCause; };
  const snapshotError = await capturedRefreshError(
    refreshDenunciaServiceMessageLocked(CHANNEL_ID, snapshot.dependencies),
    "snapshot",
  );
  assert.equal(snapshotError.originalError, snapshotCause);

  const fetch = harness();
  const fetchCause = new Error("Discord fetch indisponível");
  fetch.dependencies.fetchMessage = async () => { throw fetchCause; };
  const fetchError = await capturedRefreshError(
    refreshDenunciaServiceMessageLocked(CHANNEL_ID, fetch.dependencies),
    "fetch",
  );
  assert.equal(fetchError.originalError, fetchCause);

  const detection = harness({ messageKind: "unexpected" });
  const detectionError = await capturedRefreshError(
    refreshDenunciaServiceMessageLocked(CHANNEL_ID, detection.dependencies),
    "detection",
  );
  assert.equal(detectionError.context.snapshotSource, "structured");
  assert.equal(detectionError.context.messageKind, "unexpected");
});

test("falhas de importação, conversão V1, aplicação V2 e fallback preservam estágio", async () => {
  const legacyImport = harness({
    reportValue: report({ involved: null, approximateDate: null, description: null }),
  });
  const importCause = new Error("backfill indisponível");
  legacyImport.dependencies.reportStore.importLegacySnapshot = () => { throw importCause; };
  const importError = await capturedRefreshError(
    refreshDenunciaServiceMessageLocked(CHANNEL_ID, legacyImport.dependencies),
    "legacy_import",
  );
  assert.equal(importError.originalError, importCause);
  assert.equal(importError.context.snapshotSource, "legacy_import");

  const discordCause = Object.assign(new Error("Invalid Form Body"), {
    code: 50035,
    status: 400,
    rawError: { message: "Invalid Form Body", code: 50035, errors: { components: {} } },
  });
  const clear = harness({ messageOptions: { failEditAt: 1, failError: discordCause } });
  clear.dependencies.operation = "claim";
  const clearError = await capturedRefreshError(
    refreshDenunciaServiceMessageLocked(CHANNEL_ID, clear.dependencies),
    "clear_v1",
  );
  const metadata = denunciaServiceRefreshErrorMetadata(clearError);
  assert.equal(metadata.operation, "claim");
  assert.equal(metadata.discordCode, 50035);
  assert.equal(metadata.discordStatus, 400);
  assert.deepEqual(metadata.discordRawError, discordCause.rawError);

  const apply = harness({ messageKind: "intermediate", messageOptions: { failEditAt: 1 } });
  await capturedRefreshError(
    refreshDenunciaServiceMessageLocked(CHANNEL_ID, apply.dependencies),
    "apply_v2",
  );

  const fallbackFields = legacyEmbed().fields.filter(
    ({ name }) => name !== "Descrição clara do ocorrido",
  );
  const fallback = harness({
    reportValue: report({ involved: null, approximateDate: null, description: null }),
    messageOptions: { embedOverrides: { fields: fallbackFields }, failEditAt: 1 },
  });
  const fallbackError = await capturedRefreshError(
    refreshDenunciaServiceMessageLocked(CHANNEL_ID, fallback.dependencies),
    "fallback_v1",
  );
  assert.equal(fallbackError.context.snapshotSource, "legacy_fallback");
  assert.equal(fallbackError.context.messageKind, "v1");
});

test("claim locked persiste responsável e renderiza status e área atuais", async () => {
  const h = harness({
    assignmentValue: assignment({
      denunciaReportStatus: "IN_ANALYSIS",
      assignedRoleId: "role-claim",
    }),
  });
  const result = await claimDenunciaServiceAndRefreshLocked(
    CHANNEL_ID,
    "staff-claim",
    "role-claim",
    h.dependencies,
  );

  assert.equal(result.changed, true);
  assert.equal(result.refresh.kind, "updated_v2");
  assert.equal(h.getAssignment().assignedStaffId, "staff-claim");
  assert.equal(h.message.id, MAIN_MESSAGE_ID);
  assert.match(serializedText(h.message), /staff-claim/);
  assert.match(serializedText(h.message), /role-claim/);
  assert.match(serializedText(h.message), /🟡 Em análise/);
  assert.deepEqual(serializedCustomIds(h.message), [
    "ticket_claim",
    "ticket_transfer",
    "ticket_notify",
    "ticket_add_player",
    "ticket_close",
  ]);
});

test("route locked remove responsável, troca área e permite claim posterior", async () => {
  const h = harness({
    assignmentValue: assignment({
      denunciaReportStatus: "COMPLETED",
      assignedStaffId: "staff-route",
      assignedRoleId: "role-old",
    }),
  });
  const routed = await routeDenunciaServiceAndRefreshLocked(
    CHANNEL_ID,
    "staff-route",
    "role-new",
    h.dependencies,
  );
  assert.equal(routed.changed, true);
  assert.equal(h.getAssignment().assignedStaffId, null);
  assert.equal(h.getAssignment().assignedRoleId, "role-new");
  assert.match(serializedText(h.message), /role-new/);
  assert.match(serializedText(h.message), /🟢 Concluso/);

  const claimed = await claimDenunciaServiceAndRefreshLocked(
    CHANNEL_ID,
    "staff-after-route",
    "role-new",
    h.dependencies,
  );
  assert.equal(claimed.changed, true);
  assert.match(serializedText(h.message), /staff-after-route/);
  assert.match(serializedText(h.message), /role-new/);
});

test("denúncia nascida V2 permanece V2 em claim, route e status", async () => {
  const initialPayload = buildDenunciaServiceMessage({
    authorId: "author-refresh",
    ...immutableData,
    reportStatus: "OPEN",
    assignedStaffId: null,
    assignedRoleId: "role-original",
  });
  const h = harness({
    messageKind: "v2",
    messageOptions: { v2Components: initialPayload.components },
  });

  const claimed = await claimDenunciaServiceAndRefreshLocked(
    CHANNEL_ID,
    "staff-born-v2",
    "role-original",
    h.dependencies,
  );
  assert.equal(claimed.refresh.kind, "updated_v2");
  assert.equal(claimed.refresh.converted, false);

  const routed = await routeDenunciaServiceAndRefreshLocked(
    CHANNEL_ID,
    "staff-born-v2",
    "role-born-v2",
    h.dependencies,
  );
  assert.equal(routed.refresh.kind, "updated_v2");
  assert.equal(routed.refresh.converted, false);

  const status = await updateDenunciaTicketStatus(
    statusPayload("IN_ANALYSIS"),
    GUILD_ID,
    statusDependencies(h),
  );
  assert.deepEqual(status, { kind: "updated" });
  assert.equal(detectDenunciaServiceMessageKind(h.message), "v2");
  assert.equal(h.editCalls.length, 3);
  assert.equal(h.editCalls.every(({ flags }) => flags === MessageFlags.IsComponentsV2), true);
  assert.equal(h.editCalls.every((payload) => !("content" in payload)), true);
  assert.equal(h.editCalls.every((payload) => !("embeds" in payload)), true);
  assert.match(serializedText(h.message), /role-born-v2/);
  assert.match(serializedText(h.message), /🟡 Em análise/);
});

test("claim de legado não importável mantém fallback V1 operacional", async () => {
  const fields = legacyEmbed().fields.filter(
    ({ name }) => name !== "Descrição clara do ocorrido",
  );
  const h = harness({
    assignmentValue: assignment({ assignedRoleId: null }),
    reportValue: report({ involved: null, approximateDate: null, description: null }),
    messageOptions: { embedOverrides: { fields } },
  });
  const result = await claimDenunciaServiceAndRefreshLocked(
    CHANNEL_ID,
    "staff-fallback",
    null,
    h.dependencies,
  );
  assert.equal(result.changed, true);
  assert.equal(result.refresh.kind, "updated_v1_fallback");
  assert.equal(detectDenunciaServiceMessageKind(h.message), "v1");
  assert.equal(h.getAssignment().assignedStaffId, "staff-fallback");
});

test("route de legado não importável atualiza o fallback V1", async () => {
  const fields = legacyEmbed().fields.filter(
    ({ name }) => name !== "Data e horário aproximados",
  );
  const h = harness({
    assignmentValue: assignment({
      assignedStaffId: "staff-fallback-route",
      assignedRoleId: "role-old",
    }),
    reportValue: report({ involved: null, approximateDate: null, description: null }),
    messageOptions: { embedOverrides: { fields } },
  });
  const result = await routeDenunciaServiceAndRefreshLocked(
    CHANNEL_ID,
    "staff-fallback-route",
    "role-fallback-route",
    h.dependencies,
  );
  assert.equal(result.changed, true);
  assert.equal(result.refresh.kind, "updated_v1_fallback");
  const updatedFields = h.message.embeds[0].fields;
  assert.equal(
    updatedFields.find(({ name }) => name === "Responsável").value,
    "Aguardando atendimento",
  );
  assert.equal(
    updatedFields.find(({ name }) => name === "Área").value,
    "<@&role-fallback-route>",
  );
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function statusPayload(status) {
  return {
    reportId: REPORT_ID,
    ticketChannelId: CHANNEL_ID,
    status,
    changedByUserId: "staff-status",
    changedAt: "2026-09-21T12:00:00.000Z",
  };
}

function statusDependencies(h) {
  return {
    assignmentStore: h.assignmentStore,
    reportStore: h.reportStore,
    fetchChannel: async () => ({
      id: CHANNEL_ID,
      guildId: GUILD_ID,
      fetchMessage: async () => h.message,
    }),
  };
}

test("concorrência claim → status termina com responsável e status novos", async () => {
  const h = harness({ assignmentValue: assignment({ assignedRoleId: null }) });
  const fetchStarted = deferred();
  const releaseFetch = deferred();
  const originalFetch = h.dependencies.fetchMessage;
  let blockOnce = true;
  h.dependencies.fetchMessage = async (...args) => {
    if (blockOnce) {
      blockOnce = false;
      fetchStarted.resolve();
      await releaseFetch.promise;
    }
    return originalFetch(...args);
  };

  const claim = enqueueServiceAction(CHANNEL_ID, () =>
    claimDenunciaServiceAndRefreshLocked(
      CHANNEL_ID,
      "staff-concurrent",
      null,
      h.dependencies,
    ));
  await fetchStarted.promise;
  const status = updateDenunciaTicketStatus(
    statusPayload("IN_ANALYSIS"),
    GUILD_ID,
    statusDependencies(h),
  );
  releaseFetch.resolve();
  await Promise.all([claim, status]);

  assert.equal(h.getAssignment().assignedStaffId, "staff-concurrent");
  assert.equal(h.getAssignment().denunciaReportStatus, "IN_ANALYSIS");
  assert.match(serializedText(h.message), /staff-concurrent/);
  assert.match(serializedText(h.message), /🟡 Em análise/);
});

test("concorrência status → route termina com status e área novos", async () => {
  const h = harness({ assignmentValue: assignment({ assignedStaffId: "staff-route" }) });
  const editStarted = deferred();
  const releaseEdit = deferred();
  const originalEdit = h.message.edit.bind(h.message);
  let blockOnce = true;
  h.message.edit = async (payload) => {
    if (blockOnce) {
      blockOnce = false;
      editStarted.resolve();
      await releaseEdit.promise;
    }
    return originalEdit(payload);
  };

  const status = updateDenunciaTicketStatus(
    statusPayload("IN_ANALYSIS"),
    GUILD_ID,
    statusDependencies(h),
  );
  await editStarted.promise;
  const route = enqueueServiceAction(CHANNEL_ID, () =>
    routeDenunciaServiceAndRefreshLocked(
      CHANNEL_ID,
      "staff-route",
      "role-concurrent",
      h.dependencies,
    ));
  releaseEdit.resolve();
  await Promise.all([status, route]);

  assert.equal(h.getAssignment().denunciaReportStatus, "IN_ANALYSIS");
  assert.equal(h.getAssignment().assignedRoleId, "role-concurrent");
  assert.equal(h.getAssignment().assignedStaffId, null);
  assert.match(serializedText(h.message), /🟡 Em análise/);
  assert.match(serializedText(h.message), /role-concurrent/);
});

test("concorrência route → claim mantém área nova e responsável correto", async () => {
  const h = harness({ assignmentValue: assignment({ assignedStaffId: "staff-route" }) });
  const fetchStarted = deferred();
  const releaseFetch = deferred();
  const originalFetch = h.dependencies.fetchMessage;
  let blockOnce = true;
  h.dependencies.fetchMessage = async (...args) => {
    if (blockOnce) {
      blockOnce = false;
      fetchStarted.resolve();
      await releaseFetch.promise;
    }
    return originalFetch(...args);
  };
  const route = enqueueServiceAction(CHANNEL_ID, () =>
    routeDenunciaServiceAndRefreshLocked(
      CHANNEL_ID,
      "staff-route",
      "role-next",
      h.dependencies,
    ));
  await fetchStarted.promise;
  const claim = enqueueServiceAction(CHANNEL_ID, () =>
    claimDenunciaServiceAndRefreshLocked(
      CHANNEL_ID,
      "staff-next",
      "role-next",
      h.dependencies,
    ));
  releaseFetch.resolve();
  await Promise.all([route, claim]);

  assert.equal(h.getAssignment().assignedRoleId, "role-next");
  assert.equal(h.getAssignment().assignedStaffId, "staff-next");
  assert.match(serializedText(h.message), /role-next/);
  assert.match(serializedText(h.message), /staff-next/);
});

test("callbacks concorrentes nunca removem COMPLETED", async () => {
  for (const statuses of [
    ["IN_ANALYSIS", "COMPLETED"],
    ["COMPLETED", "IN_ANALYSIS"],
  ]) {
    const h = harness();
    await Promise.all(statuses.map((status) =>
      updateDenunciaTicketStatus(
        statusPayload(status),
        GUILD_ID,
        statusDependencies(h),
      )));
    assert.equal(h.getAssignment().denunciaReportStatus, "COMPLETED");
    assert.match(serializedText(h.message), /🟢 Concluso/);
  }
});
