import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { EmbedBuilder } from "discord.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDenunciaEvidenceStore } from "../dist/data/denunciaEvidenceStore.js";
import {
  extractLegacyDenunciaImmutableData,
  loadDenunciaServiceSnapshot,
} from "../dist/services/denunciaServiceSnapshot.js";
import { splitLongEmbedFields } from "../dist/utils/discordEmbed.js";

const REPORT_ID = "report-legacy-1";
const CHANNEL_ID = "channel-legacy-1";
const GUILD_ID = "guild-legacy-1";
const AUTHOR_ID = "author-legacy-1";
const MAIN_MESSAGE_ID = "message-legacy-1";

const immutableData = {
  involved: "42 / José d'Ávila 🎭",
  approximateDate: "20/09/2026 às 23h — aproximadamente",
  description: "Ação com caracteres especiais & emoji 🚨",
};

function legacyFields(overrides = {}) {
  return [
    { name: "Denunciante", value: `<@${AUTHOR_ID}>`, inline: true },
    { name: "ID/nome dos envolvidos", value: immutableData.involved, inline: false },
    { name: "Data e horário aproximados", value: immutableData.approximateDate, inline: false },
    { name: "Descrição clara do ocorrido", value: immutableData.description, inline: false },
    { name: "Status", value: "🔴 Aberto", inline: true },
    { name: "Responsável", value: "valor visual legado", inline: true },
    { name: "Área", value: "área visual legada", inline: true },
  ].map((field) => ({ ...field, ...(overrides[field.name] ?? {}) }));
}

function legacyEmbed(fields = legacyFields()) {
  return { title: "Nova Denúncia", fields };
}

function withoutField(name) {
  return legacyFields().filter((field) => field.name !== name);
}

function assignment(overrides = {}) {
  return {
    channelId: CHANNEL_ID,
    guildId: GUILD_ID,
    serviceKind: "ticket",
    ticketType: "denuncia",
    denunciaReportId: REPORT_ID,
    denunciaReportStatus: "IN_ANALYSIS",
    originalChannelName: "denuncia-legada",
    mainMessageId: MAIN_MESSAGE_ID,
    assignedStaffId: "staff-1",
    assignedRoleId: "role-1",
    assignedRoleOverwriteCreated: true,
    isClosing: false,
    createdAt: "2026-09-20T00:00:00.000Z",
    updatedAt: "2026-09-20T00:00:00.000Z",
    ...overrides,
  };
}

function storeFixture(snapshot = "legacy") {
  const directory = mkdtempSync(join(tmpdir(), "ashland-snapshot-"));
  const path = join(directory, "test.sqlite");
  let store = createDenunciaEvidenceStore(path);
  store.registerReport({
    reportId: REPORT_ID,
    ticketChannelId: CHANNEL_ID,
    guildId: GUILD_ID,
    authorId: AUTHOR_ID,
    ...immutableData,
  });
  store.close();

  if (snapshot !== "modern") {
    const database = new Database(path);
    if (snapshot === "partial") {
      database.prepare(`
        UPDATE denuncia_reports
        SET involved = ?, approximate_date = NULL, description = ?
        WHERE report_id = ?
      `).run(immutableData.involved, immutableData.description, REPORT_ID);
    } else {
      database.prepare(`
        UPDATE denuncia_reports
        SET involved = NULL, approximate_date = NULL, description = NULL
        WHERE report_id = ?
      `).run(REPORT_ID);
    }
    database.close();
  }

  store = createDenunciaEvidenceStore(path);
  return {
    directory,
    path,
    get store() { return store; },
    reopen() {
      store.close();
      store = createDenunciaEvidenceStore(path);
      return store;
    },
    close() {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

function importInput(overrides = {}) {
  return {
    reportId: REPORT_ID,
    ticketChannelId: CHANNEL_ID,
    guildId: GUILD_ID,
    ...immutableData,
    ...overrides,
  };
}

function loaderDependencies(store, assignmentValue, fetchMessage) {
  return {
    assignmentStore: { getByChannelId: () => assignmentValue },
    reportStore: store,
    ...(fetchMessage ? { fetchMessage } : {}),
  };
}

test("parser legado extrai o V1 completo e ignora Status, Responsável, Área e extras", () => {
  const fields = legacyFields();
  fields.splice(1, 0, { name: "Campo histórico desconhecido", value: "preservado no Embed" });
  const result = extractLegacyDenunciaImmutableData([legacyEmbed(fields)]);

  assert.deepEqual(result, { kind: "extracted", data: immutableData });
});

test("parser rejeita cada campo obrigatório ausente", () => {
  const cases = [
    ["ID/nome dos envolvidos", "missing_involved"],
    ["Data e horário aproximados", "missing_approximate_date"],
    ["Descrição clara do ocorrido", "missing_description"],
  ];

  for (const [label, reason] of cases) {
    assert.deepEqual(
      extractLegacyDenunciaImmutableData([legacyEmbed(withoutField(label))]),
      { kind: "not_importable", reason },
    );
  }
});

test("parser rejeita valor vazio, whitespace e placeholders", () => {
  for (const value of ["", "   ", "Não informado", "[Não informado]"]) {
    const fields = legacyFields({
      "ID/nome dos envolvidos": { value },
    });
    assert.deepEqual(
      extractLegacyDenunciaImmutableData([legacyEmbed(fields)]),
      { kind: "not_importable", reason: "empty_value" },
    );
  }
});

test("parser preserva descrição em uma parte, caracteres especiais e emoji", () => {
  const result = extractLegacyDenunciaImmutableData([legacyEmbed()]);
  assert.equal(result.kind, "extracted");
  assert.equal(result.data.description, immutableData.description);
  assert.equal(result.data.involved, immutableData.involved);
  assert.equal(result.data.approximateDate, immutableData.approximateDate);
});

test("parser recompõe continuações válidas na ordem sem inventar separadores", () => {
  const fields = withoutField("Descrição clara do ocorrido");
  fields.splice(3, 0,
    { name: "Descrição clara do ocorrido", value: "parte 1" },
    { name: "Descrição clara do ocorrido (continuação 2)", value: "parte 2" },
    { name: "Descrição clara do ocorrido (continuação 3)", value: "parte 3" },
  );
  const result = extractLegacyDenunciaImmutableData([legacyEmbed(fields)]);

  assert.equal(result.kind, "extracted");
  assert.equal(result.data.description, "parte 1parte 2parte 3");
});

test("parser rejeita continuação sem base, gap, duplicidade e parte fora de ordem", () => {
  const base = withoutField("Descrição clara do ocorrido");
  const cases = [
    [...base, { name: "Descrição clara do ocorrido (continuação 2)", value: "órfã" }],
    [
      ...base.slice(0, 3),
      { name: "Descrição clara do ocorrido", value: "parte 1" },
      { name: "Descrição clara do ocorrido (continuação 3)", value: "parte 3" },
      ...base.slice(3),
    ],
    [
      ...base.slice(0, 3),
      { name: "Descrição clara do ocorrido", value: "parte 1" },
      { name: "Descrição clara do ocorrido (continuação 2)", value: "parte 2a" },
      { name: "Descrição clara do ocorrido (continuação 2)", value: "parte 2b" },
      ...base.slice(3),
    ],
    [
      ...base.slice(0, 3),
      { name: "Descrição clara do ocorrido", value: "parte 1" },
      { name: "Campo intercalado", value: "ambíguo" },
      { name: "Descrição clara do ocorrido (continuação 2)", value: "parte 2" },
      ...base.slice(3),
    ],
  ];

  for (const fields of cases) {
    assert.equal(
      extractLegacyDenunciaImmutableData([legacyEmbed(fields)]).reason,
      "invalid_description_continuation",
    );
  }
});

test("parser rejeita duplicidade, ordem incompatível e Embed ambíguo", () => {
  const duplicate = legacyFields();
  duplicate.push({ name: "ID/nome dos envolvidos", value: "outro" });
  assert.equal(
    extractLegacyDenunciaImmutableData([legacyEmbed(duplicate)]).reason,
    "duplicate_field",
  );

  const wrongOrder = legacyFields();
  [wrongOrder[1], wrongOrder[2]] = [wrongOrder[2], wrongOrder[1]];
  assert.equal(
    extractLegacyDenunciaImmutableData([legacyEmbed(wrongOrder)]).reason,
    "invalid_field_order",
  );
  assert.equal(
    extractLegacyDenunciaImmutableData([legacyEmbed(), legacyEmbed()]).reason,
    "ambiguous_embed",
  );
  assert.equal(
    extractLegacyDenunciaImmutableData([{ title: "Denúncia antiga", fields: legacyFields() }]).reason,
    "compatible_embed_not_found",
  );
});

test("formato histórico anterior aos três campos permanece em fallback V1", () => {
  const result = extractLegacyDenunciaImmutableData([legacyEmbed([
    { name: "Denunciante", value: `<@${AUTHOR_ID}>` },
    { name: "Motivo", value: "Motivo legado" },
    { name: "Descrição", value: "Descrição legada" },
    { name: "Provas", value: "Provas legadas" },
  ])]);
  assert.deepEqual(result, { kind: "not_importable", reason: "missing_involved" });
});

test("recomposição segue a perda real de whitespace do splitLongEmbedFields", () => {
  const original = `${"a".repeat(1020)}   ${"b".repeat(1100)}   ${"c".repeat(1100)}`;
  const embed = splitLongEmbedFields(
    new EmbedBuilder({
      title: "Nova Denúncia",
      fields: [
        { name: "ID/nome dos envolvidos", value: immutableData.involved },
        { name: "Data e horário aproximados", value: immutableData.approximateDate },
        { name: "Descrição clara do ocorrido", value: original },
      ],
    }),
  ).toJSON();
  const result = extractLegacyDenunciaImmutableData([embed]);
  const persistedChunks = embed.fields
    .filter(({ name }) => name.startsWith("Descrição clara do ocorrido"))
    .map(({ value }) => value);

  assert.equal(result.kind, "extracted");
  assert.equal(result.data.description, persistedChunks.join(""));
  assert.notEqual(result.data.description, original);
});

test("backfill grava os três valores atomicamente e sobrevive ao restart", () => {
  const fixture = storeFixture();
  try {
    const result = fixture.store.importLegacySnapshot(importInput());
    assert.equal(result.kind, "imported");
    assert.deepEqual(
      {
        involved: result.report.involved,
        approximateDate: result.report.approximateDate,
        description: result.report.description,
      },
      immutableData,
    );

    const reopened = fixture.reopen().getReportById(REPORT_ID);
    assert.equal(reopened.involved, immutableData.involved);
    assert.equal(reopened.approximateDate, immutableData.approximateDate);
    assert.equal(reopened.description, immutableData.description);
  } finally { fixture.close(); }
});

test("backfill inválido não realiza escrita parcial", () => {
  const fixture = storeFixture();
  try {
    const result = fixture.store.importLegacySnapshot(importInput({ description: " " }));
    assert.deepEqual(
      { kind: result.kind, reason: result.reason },
      { kind: "conflict", reason: "invalid_data" },
    );
    const report = fixture.store.getReportById(REPORT_ID);
    assert.equal(report.involved, null);
    assert.equal(report.approximateDate, null);
    assert.equal(report.description, null);
  } finally { fixture.close(); }
});

test("backfill idêntico é idempotente e divergente não sobrescreve", () => {
  const fixture = storeFixture();
  try {
    const first = fixture.store.importLegacySnapshot(importInput());
    const updatedAt = first.report.updatedAt;
    const same = fixture.store.importLegacySnapshot(importInput());
    assert.equal(same.kind, "already_present");
    assert.equal(same.report.updatedAt, updatedAt);

    const divergent = fixture.store.importLegacySnapshot(
      importInput({ description: "conteúdo divergente" }),
    );
    assert.deepEqual(
      { kind: divergent.kind, reason: divergent.reason },
      { kind: "conflict", reason: "immutable_mismatch" },
    );
    assert.equal(
      fixture.store.getReportById(REPORT_ID).description,
      immutableData.description,
    );
  } finally { fixture.close(); }
});

test("backfill distingue registro inexistente, contexto divergente e snapshot parcial", () => {
  const fixture = storeFixture("partial");
  try {
    assert.equal(
      fixture.store.importLegacySnapshot(importInput()).reason,
      "partial_snapshot",
    );
    assert.equal(
      fixture.store.importLegacySnapshot(importInput({ guildId: "outra-guild" })).reason,
      "context_mismatch",
    );
    assert.deepEqual(
      fixture.store.importLegacySnapshot(importInput({ reportId: "inexistente" })),
      { kind: "report_not_found" },
    );
  } finally { fixture.close(); }
});

test("snapshot moderno não é alterado pelo backfill", () => {
  const fixture = storeFixture("modern");
  try {
    const before = fixture.store.getReportById(REPORT_ID);
    const same = fixture.store.importLegacySnapshot(importInput());
    const divergent = fixture.store.importLegacySnapshot(
      importInput({ involved: "outro envolvido" }),
    );
    assert.equal(same.kind, "already_present");
    assert.equal(divergent.reason, "immutable_mismatch");
    assert.deepEqual(fixture.store.getReportById(REPORT_ID), before);
  } finally { fixture.close(); }
});

test("loader moderno usa somente SQLite e nunca chama fetch Discord", async () => {
  const fixture = storeFixture("modern");
  let fetchCalls = 0;
  try {
    const result = await loadDenunciaServiceSnapshot(
      CHANNEL_ID,
      loaderDependencies(fixture.store, assignment(), async () => {
        fetchCalls += 1;
        throw new Error("fetch não deveria ser chamado");
      }),
    );
    assert.equal(result.kind, "ready");
    assert.equal(result.source, "structured");
    assert.equal(fetchCalls, 0);
    assert.deepEqual(result.snapshot, {
      reportId: REPORT_ID,
      guildId: GUILD_ID,
      channelId: CHANNEL_ID,
      mainMessageId: MAIN_MESSAGE_ID,
      authorId: AUTHOR_ID,
      ...immutableData,
      reportStatus: "IN_ANALYSIS",
      assignedStaffId: "staff-1",
      assignedRoleId: "role-1",
    });
  } finally { fixture.close(); }
});

test("loader V1 recuperável busca mainMessageId, persiste, relê e não edita", async () => {
  const fixture = storeFixture();
  const fetchCalls = [];
  let editCalls = 0;
  try {
    const result = await loadDenunciaServiceSnapshot(
      CHANNEL_ID,
      loaderDependencies(fixture.store, assignment(), async (...args) => {
        fetchCalls.push(args);
        return {
          embeds: [legacyEmbed(legacyFields({
            Denunciante: { value: "<@autor-visual-divergente>" },
            Status: { value: "🟢 Concluso" },
            Responsável: { value: "<@staff-visual-divergente>" },
            Área: { value: "<@&area-visual-divergente>" },
          }))],
          async edit() { editCalls += 1; },
        };
      }),
    );
    assert.equal(result.kind, "ready");
    assert.equal(result.source, "legacy_import");
    assert.deepEqual(fetchCalls, [[GUILD_ID, CHANNEL_ID, MAIN_MESSAGE_ID]]);
    assert.equal(editCalls, 0);
    assert.deepEqual(
      {
        involved: fixture.store.getReportById(REPORT_ID).involved,
        approximateDate: fixture.store.getReportById(REPORT_ID).approximateDate,
        description: fixture.store.getReportById(REPORT_ID).description,
      },
      immutableData,
    );
    assert.equal(result.snapshot.authorId, AUTHOR_ID);
    assert.equal(result.snapshot.reportStatus, "IN_ANALYSIS");
    assert.equal(result.snapshot.assignedStaffId, "staff-1");
    assert.equal(result.snapshot.assignedRoleId, "role-1");

    const second = await loadDenunciaServiceSnapshot(
      CHANNEL_ID,
      loaderDependencies(fixture.store, assignment(), async () => {
        throw new Error("snapshot importado não deve buscar a mensagem novamente");
      }),
    );
    assert.equal(second.kind, "ready");
    assert.equal(second.source, "structured");
  } finally { fixture.close(); }
});

test("loader V1 irrecuperável retorna fallback sem persistência parcial ou edit", async () => {
  const fixture = storeFixture();
  let editCalls = 0;
  try {
    const result = await loadDenunciaServiceSnapshot(
      CHANNEL_ID,
      loaderDependencies(fixture.store, assignment(), async () => ({
        embeds: [legacyEmbed(withoutField("Descrição clara do ocorrido"))],
        async edit() { editCalls += 1; },
      })),
    );
    assert.deepEqual(result, {
      kind: "fallback_v1",
      reason: "legacy_not_importable",
      legacyReason: "missing_description",
    });
    assert.equal(editCalls, 0);
    const report = fixture.store.getReportById(REPORT_ID);
    assert.equal(report.involved, null);
    assert.equal(report.approximateDate, null);
    assert.equal(report.description, null);
  } finally { fixture.close(); }
});

test("loader rejeita assignment não denúncia e metadados obrigatórios ausentes", async () => {
  const fixture = storeFixture("modern");
  try {
    const cases = [
      [undefined, "assignment_not_found"],
      [assignment({ ticketType: "suporte" }), "assignment_not_denuncia"],
      [assignment({ denunciaReportId: null }), "missing_report_id"],
      [assignment({ denunciaReportStatus: null }), "missing_report_status"],
      [assignment({ mainMessageId: " " }), "invalid_main_message_id"],
    ];
    for (const [value, reason] of cases) {
      const result = await loadDenunciaServiceSnapshot(
        CHANNEL_ID,
        loaderDependencies(fixture.store, value),
      );
      assert.deepEqual(result, { kind: "invalid", reason });
    }
  } finally { fixture.close(); }
});

test("loader detecta reportId, channel, guild divergentes e report inexistente", async () => {
  const fixture = storeFixture("modern");
  try {
    const report = fixture.store.getReportById(REPORT_ID);
    const noImport = () => assert.fail("backfill não deveria ser chamado");
    const fakeStore = (byId, byChannel) => ({
      getReportById: () => byId,
      getReportByChannelId: () => byChannel,
      importLegacySnapshot: noImport,
    });
    const cases = [
      [assignment({ denunciaReportId: "report-2" }), fakeStore(undefined, report), "report_id_mismatch"],
      [assignment(), fakeStore(undefined, undefined), "report_not_found"],
      [assignment(), fakeStore({ ...report, ticketChannelId: "outro-canal" }, undefined), "channel_mismatch"],
      [assignment(), fakeStore({ ...report, guildId: "outra-guild" }, report), "guild_mismatch"],
    ];
    for (const [assignmentValue, reportStore, reason] of cases) {
      const result = await loadDenunciaServiceSnapshot(CHANNEL_ID, {
        assignmentStore: { getByChannelId: () => assignmentValue },
        reportStore,
      });
      assert.deepEqual(result, { kind: "invalid", reason });
    }
  } finally { fixture.close(); }
});

test("loader trata snapshot parcial conservadoramente sem fetch ou merge", async () => {
  const fixture = storeFixture("partial");
  let fetchCalls = 0;
  try {
    const result = await loadDenunciaServiceSnapshot(
      CHANNEL_ID,
      loaderDependencies(fixture.store, assignment(), async () => {
        fetchCalls += 1;
        return { embeds: [legacyEmbed()] };
      }),
    );
    assert.deepEqual(result, { kind: "fallback_v1", reason: "partial_snapshot" });
    assert.equal(fetchCalls, 0);
  } finally { fixture.close(); }
});

test("criação direta usa a view V2 sem acoplar o loader de snapshot", () => {
  const root = process.cwd();
  const ticketSource = readFileSync(join(root, "src/handlers/ticketHandler.ts"), "utf8");
  assert.match(ticketSource, /buildDenunciaServiceMessage\(\{/);
  assert.doesNotMatch(ticketSource, /denunciaServiceSnapshot|loadDenunciaServiceSnapshot/);

  const refreshSource = readFileSync(
    join(root, "src", "services", "denunciaServiceMessageRefresh.ts"),
    "utf8",
  );
  const snapshotSource = readFileSync(
    join(root, "src", "services", "denunciaServiceSnapshot.ts"),
    "utf8",
  );
  assert.match(refreshSource, /loadDenunciaServiceSnapshot/);
  assert.match(snapshotSource, /extractLegacyDenunciaImmutableData/);
  assert.match(refreshSource, /messageKind === "v1"/);
  assert.match(refreshSource, /updated_v1_fallback/);
});
