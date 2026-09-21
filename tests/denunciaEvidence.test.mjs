import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createDenunciaEvidenceStore,
  DENUNCIA_EVIDENCE_SCHEMA_VERSION,
} from "../dist/data/denunciaEvidenceStore.js";
import {
  collectEvidenceForMessage,
  extractHttpUrls,
  finalizeEvidenceForInteraction,
  handleDenunciaEvidenceFinalizeButton,
  handleDenunciaEvidenceMessage,
  isDenunciaEvidenceFinalizeCustomId,
  isSupportedImageAttachment,
  isVideoAttachment,
} from "../dist/handlers/denunciaEvidenceHandler.js";
import { ComponentType, MessageFlags } from "discord.js";
import { buildDenunciaEvidenceCollectionMessage } from "../dist/utils/denunciaEvidenceView.js";

const context = {
  reportId: "report-1",
  ticketChannelId: "channel-1",
  guildId: "guild-1",
  authorId: "author-1",
  involved: "123 / Jogador",
  approximateDate: "10/09/2026 por volta das 22h",
  description: "Descrição clara do ocorrido",
};

function assignment(overrides = {}) {
  return {
    channelId: context.ticketChannelId,
    guildId: context.guildId,
    serviceKind: "ticket",
    ticketType: "denuncia",
    denunciaReportId: context.reportId,
    ...overrides,
  };
}

function assignmentStore(value = assignment()) {
  return { getByChannelId: () => value };
}

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "ashland-evidence-"));
  const path = join(directory, "test.sqlite");
  const store = createDenunciaEvidenceStore(path);
  store.registerReport(context);
  store.setCollectionMessageId(context.reportId, context.ticketChannelId, "collection-1");
  return {
    directory,
    path,
    store,
    close() {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

function message(overrides = {}) {
  return {
    messageId: "message-1",
    channelId: context.ticketChannelId,
    guildId: context.guildId,
    authorId: context.authorId,
    content: "",
    attachments: [],
    ...overrides,
  };
}

function imageAttachment(overrides = {}) {
  return {
    id: "attachment-1",
    name: "print.png",
    contentType: "image/png",
    size: 12345,
    url: "https://cdn.discordapp.com/attachments/a/print.png?token=signed",
    ...overrides,
  };
}

function addLink(store, overrides = {}) {
  return store.addEvidence(context, [{
    sourceMessageId: "message-link",
    evidenceType: "LINK",
    evidenceUrl: "https://medal.tv/games/example",
    ...overrides,
  }]);
}

function finalizeInteraction({
  userId = context.authorId,
  legacy = false,
  updateError,
} = {}) {
  const replies = [];
  const updates = [];
  const collecting = buildDenunciaEvidenceCollectionMessage(context.reportId);
  const message = legacy
    ? {
        id: "collection-1",
        content: null,
        embeds: [{ title: "Envio de provas" }],
        components: [{
          type: ComponentType.ActionRow,
          components: [{
            type: ComponentType.Button,
            custom_id: `denuncia_evidence:finalize:${context.reportId}`,
          }],
        }],
      }
    : {
        id: "collection-1",
        content: null,
        embeds: [],
        components: collecting.components,
        flags: { has: (flag) => flag === MessageFlags.IsComponentsV2 },
      };
  const interaction = {
    customId: `denuncia_evidence:finalize:${context.reportId}`,
    guildId: context.guildId,
    channelId: context.ticketChannelId,
    user: { id: userId },
    message,
    async reply(payload) { replies.push(payload); },
    async update(payload) {
      updates.push(payload);
      if (updateError) throw updateError;
    },
  };
  return { interaction, message, replies, updates };
}

function evidencePanelText(payload) {
  return payload.components[0].toJSON().components
    .filter(({ type }) => type === ComponentType.TextDisplay)
    .map(({ content }) => content)
    .join("\n");
}

function reportTableColumns(path) {
  const database = new Database(path, { readonly: true });
  try {
    return new Map(
      database.prepare("PRAGMA table_info(denuncia_reports)").all()
        .map((column) => [column.name, column]),
    );
  } finally {
    database.close();
  }
}

test("schema v3 cria as colunas estruturadas nullable sem default", () => {
  const f = fixture();
  try {
    const columns = reportTableColumns(f.path);
    for (const name of ["involved", "approximate_date", "description"]) {
      assert.equal(columns.has(name), true);
      assert.equal(columns.get(name).notnull, 0);
      assert.equal(columns.get(name).dflt_value, null);
    }
  } finally { f.close(); }
});

test("registerReport persiste dados imutáveis com caracteres especiais e após restart", () => {
  const directory = mkdtempSync(join(tmpdir(), "ashland-report-data-"));
  const path = join(directory, "test.sqlite");
  const longDescription = "Ação em São Paulo — prova 🔥\n".repeat(100).slice(0, 2000);
  const reportInput = {
    reportId: "report-structured",
    ticketChannelId: "channel-structured",
    guildId: "guild-structured",
    authorId: "author-structured",
    involved: "ID 42 / José d'Ávila 🎭",
    approximateDate: "20/09/2026 às 23h45 — horário aproximado",
    description: longDescription,
  };
  const store = createDenunciaEvidenceStore(path);
  store.registerReport(reportInput);
  assert.deepEqual(
    {
      involved: store.getReportById(reportInput.reportId).involved,
      approximateDate: store.getReportById(reportInput.reportId).approximateDate,
      description: store.getReportById(reportInput.reportId).description,
    },
    {
      involved: reportInput.involved,
      approximateDate: reportInput.approximateDate,
      description: reportInput.description,
    },
  );
  store.close();

  const reopened = createDenunciaEvidenceStore(path);
  try {
    const report = reopened.getReportById(reportInput.reportId);
    assert.equal(report.involved, reportInput.involved);
    assert.equal(report.approximateDate, reportInput.approximateDate);
    assert.equal(report.description, reportInput.description);
    assert.equal(reopened.getUserVersion(), DENUNCIA_EVIDENCE_SCHEMA_VERSION);
  } finally {
    reopened.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("upgrade v2 preserva registros legados e inicializa os novos campos com NULL", () => {
  const directory = mkdtempSync(join(tmpdir(), "ashland-report-upgrade-"));
  const path = join(directory, "legacy.sqlite");
  const legacy = new Database(path);
  legacy.exec(`
    CREATE TABLE denuncia_reports (
      report_id TEXT PRIMARY KEY,
      ticket_channel_id TEXT NOT NULL UNIQUE,
      guild_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      evidence_state TEXT NOT NULL DEFAULT 'COLLECTING'
        CHECK(evidence_state IN ('COLLECTING', 'FINALIZED')),
      evidence_collection_message_id TEXT,
      evidence_finalized_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK(
        (evidence_state = 'COLLECTING' AND evidence_finalized_at IS NULL)
        OR (evidence_state = 'FINALIZED' AND evidence_finalized_at IS NOT NULL)
      )
    );
    INSERT INTO denuncia_reports (
      report_id, ticket_channel_id, guild_id, author_id,
      evidence_state, evidence_collection_message_id
    ) VALUES (
      'legacy-report', 'legacy-channel', 'legacy-guild', 'legacy-author',
      'COLLECTING', 'legacy-collection-message'
    );
    PRAGMA user_version = 2;
  `);
  legacy.close();

  const migrated = createDenunciaEvidenceStore(path);
  try {
    const report = migrated.getReportById("legacy-report");
    assert.equal(migrated.getUserVersion(), DENUNCIA_EVIDENCE_SCHEMA_VERSION);
    assert.equal(report.ticketChannelId, "legacy-channel");
    assert.equal(report.guildId, "legacy-guild");
    assert.equal(report.authorId, "legacy-author");
    assert.equal(report.evidenceCollectionMessageId, "legacy-collection-message");
    assert.equal(report.evidenceState, "COLLECTING");
    assert.equal(report.involved, null);
    assert.equal(report.approximateDate, null);
    assert.equal(report.description, null);
  } finally {
    migrated.close();
  }

  const reopened = createDenunciaEvidenceStore(path);
  try {
    assert.equal(reopened.getReportById("legacy-report").description, null);
  } finally {
    reopened.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("1. nova denúncia começa em COLLECTING", () => {
  const f = fixture();
  try {
    const report = f.store.getReportById(context.reportId);
    assert.equal(report.evidenceState, "COLLECTING");
    assert.equal(report.evidenceFinalizedAt, null);
    assert.equal(report.involved, context.involved);
    assert.equal(report.approximateDate, context.approximateDate);
    assert.equal(report.description, context.description);
    assert.equal(f.store.getUserVersion(), DENUNCIA_EVIDENCE_SCHEMA_VERSION);
  } finally { f.close(); }
});

test("2. attachment de imagem é registrado com metadados, sem binário", () => {
  const f = fixture();
  try {
    const result = collectEvidenceForMessage(message({ attachments: [imageAttachment()] }), {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(result.inserted, 1);
    const saved = f.store.listEvidence(context.reportId)[0];
    assert.equal(saved.evidenceType, "ATTACHMENT");
    assert.equal(saved.sourceAttachmentId, "attachment-1");
    assert.equal(saved.filename, "print.png");
    assert.equal(saved.contentType, "image/png");
    assert.equal(saved.sizeBytes, 12345);
  } finally { f.close(); }
});

test("3. link HTTP/HTTPS válido é registrado", () => {
  const f = fixture();
  try {
    const result = collectEvidenceForMessage(message({ content: "vídeo https://medal.tv/clip/abc" }), {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(result.inserted, 1);
    assert.equal(f.store.listEvidence(context.reportId)[0].evidenceType, "LINK");
  } finally { f.close(); }
});

test("4. mensagem comum sem prova é ignorada", () => {
  const f = fixture();
  try {
    const result = collectEvidenceForMessage(message({ content: "oi" }), {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(result.inserted, 0);
    assert.equal(f.store.countEvidence(context.reportId), 0);
  } finally { f.close(); }
});

test("5. mensagem de outro usuário é ignorada", () => {
  const f = fixture();
  try {
    const result = collectEvidenceForMessage(message({ authorId: "other", attachments: [imageAttachment()] }), {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(result.inserted, 0);
  } finally { f.close(); }
});

test("6. mensagem de staff não vira prova quando staff não é o autor", () => {
  const f = fixture();
  try {
    collectEvidenceForMessage(message({ authorId: "staff-1", content: "https://example.com/staff" }), {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(f.store.countEvidence(context.reportId), 0);
  } finally { f.close(); }
});

test("7. attachment de vídeo por MIME ou extensão não é aceito", () => {
  assert.equal(isVideoAttachment(imageAttachment({ name: "clip.bin", contentType: "video/mp4" })), true);
  assert.equal(isVideoAttachment(imageAttachment({ name: "clip.MOV", contentType: null })), true);
  const f = fixture();
  try {
    const result = collectEvidenceForMessage(message({ attachments: [imageAttachment({ name: "clip.webm", contentType: "video/webm" })] }), {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(result.videoRejected, true);
    assert.equal(f.store.countEvidence(context.reportId), 0);
  } finally { f.close(); }
});

test("8. vídeo gera uma única orientação para usar link", async () => {
  const f = fixture();
  try {
    const replies = [];
    const discordMessage = {
      id: "message-video",
      channelId: context.ticketChannelId,
      guildId: context.guildId,
      author: { id: context.authorId },
      content: "",
      attachments: new Map([
        ["a", imageAttachment({ id: "v1", name: "one.mp4", contentType: "video/mp4" })],
        ["b", imageAttachment({ id: "v2", name: "two.webm", contentType: "video/webm" })],
      ]),
      async reply(content) { replies.push(content); },
    };
    await handleDenunciaEvidenceMessage(discordMessage, {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(replies.length, 1);
    assert.match(replies[0], /envie um link/i);
  } finally { f.close(); }
});

test("9. múltiplos links na mesma mensagem são registrados separadamente", () => {
  const f = fixture();
  try {
    const result = collectEvidenceForMessage(message({ content: "https://a.example/x e https://b.example/y" }), {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(result.inserted, 2);
    assert.equal(f.store.countEvidence(context.reportId), 2);
  } finally { f.close(); }
});

test("10. attachment duplicado não duplica, inclusive em retry", () => {
  const f = fixture();
  try {
    const input = message({ attachments: [imageAttachment()] });
    collectEvidenceForMessage(input, { evidenceStore: f.store, assignmentStore: assignmentStore() });
    const retry = collectEvidenceForMessage(input, { evidenceStore: f.store, assignmentStore: assignmentStore() });
    assert.equal(retry.inserted, 0);
    assert.equal(f.store.countEvidence(context.reportId), 1);
  } finally { f.close(); }
});

test("11. link repetido na mesma mensagem e no retry não duplica", () => {
  const f = fixture();
  try {
    const input = message({ content: "https://example.com/a https://example.com/a" });
    collectEvidenceForMessage(input, { evidenceStore: f.store, assignmentStore: assignmentStore() });
    collectEvidenceForMessage(input, { evidenceStore: f.store, assignmentStore: assignmentStore() });
    assert.equal(f.store.countEvidence(context.reportId), 1);
  } finally { f.close(); }
});

test("12. finalizar sem provas é recusado sem alterar estado", () => {
  const f = fixture();
  try {
    assert.deepEqual(f.store.finalize(context), { kind: "no_evidence" });
    assert.equal(f.store.getReportById(context.reportId).evidenceState, "COLLECTING");
  } finally { f.close(); }
});

test("13-15. finalizar com prova muda estado e persiste timestamp", () => {
  const f = fixture();
  try {
    addLink(f.store);
    const result = f.store.finalize(context);
    assert.equal(result.kind, "finalized");
    assert.equal(result.evidenceCount, 1);
    const report = f.store.getReportById(context.reportId);
    assert.equal(report.evidenceState, "FINALIZED");
    assert.match(report.evidenceFinalizedAt, /^\d{4}-\d{2}-\d{2}T/);
  } finally { f.close(); }
});

test("16. double click/replay não finaliza duas vezes", () => {
  const f = fixture();
  try {
    addLink(f.store);
    assert.equal(f.store.finalize(context).kind, "finalized");
    assert.equal(f.store.finalize(context).kind, "not_collecting");
  } finally { f.close(); }
});

test("17. depois de FINALIZED novas mensagens não são capturadas", () => {
  const f = fixture();
  try {
    addLink(f.store);
    f.store.finalize(context);
    const result = collectEvidenceForMessage(message({ attachments: [imageAttachment()] }), {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(result.inserted, 0);
    assert.equal(f.store.countEvidence(context.reportId), 1);
  } finally { f.close(); }
});

test("18. restart preserva COLLECTING", () => {
  const f = fixture();
  f.store.close();
  const reopened = createDenunciaEvidenceStore(f.path);
  try { assert.equal(reopened.getReportById(context.reportId).evidenceState, "COLLECTING"); }
  finally { reopened.close(); rmSync(f.directory, { recursive: true, force: true }); }
});

test("19-20. restart preserva FINALIZED, timestamp e provas", () => {
  const f = fixture();
  addLink(f.store);
  f.store.finalize(context);
  f.store.close();
  const reopened = createDenunciaEvidenceStore(f.path);
  try {
    const report = reopened.getReportById(context.reportId);
    assert.equal(report.evidenceState, "FINALIZED");
    assert.ok(report.evidenceFinalizedAt);
    assert.equal(reopened.countEvidence(context.reportId), 1);
  } finally { reopened.close(); rmSync(f.directory, { recursive: true, force: true }); }
});

test("21. somente o autor original pode finalizar", () => {
  const f = fixture();
  try {
    addLink(f.store);
    const result = finalizeEvidenceForInteraction({
      reportId: context.reportId,
      ticketChannelId: context.ticketChannelId,
      guildId: context.guildId,
      userId: "staff-or-other",
      messageId: "collection-1",
    }, { evidenceStore: f.store, assignmentStore: assignmentStore() });
    assert.equal(result.kind, "invalid_context");
    assert.equal(f.store.getReportById(context.reportId).evidenceState, "COLLECTING");
  } finally { f.close(); }
});

test("22. customId forjado e contexto de outra mensagem/report são rejeitados", () => {
  assert.equal(isDenunciaEvidenceFinalizeCustomId("denuncia_evidence:finalize:report-1"), true);
  assert.equal(isDenunciaEvidenceFinalizeCustomId("denuncia_evidence:finalize:"), false);
  assert.equal(isDenunciaEvidenceFinalizeCustomId("ticket_close"), false);
  const f = fixture();
  try {
    addLink(f.store);
    const result = finalizeEvidenceForInteraction({
      reportId: context.reportId,
      ticketChannelId: context.ticketChannelId,
      guildId: context.guildId,
      userId: context.authorId,
      messageId: "forged-message",
    }, { evidenceStore: f.store, assignmentStore: assignmentStore() });
    assert.equal(result.kind, "invalid_context");
  } finally { f.close(); }
});

test("V2 COLLECTING finaliza uma evidência na mesma mensagem V2", async () => {
  const f = fixture();
  try {
    addLink(f.store);
    const h = finalizeInteraction();
    await handleDenunciaEvidenceFinalizeButton(h.interaction, {
      evidenceStore: f.store,
      assignmentStore: assignmentStore(),
    });

    assert.equal(h.interaction.message.id, "collection-1");
    assert.equal(h.updates.length, 1);
    const [update] = h.updates;
    assert.equal(update.flags, MessageFlags.IsComponentsV2);
    assert.equal(update.content, null);
    assert.deepEqual(update.embeds, []);
    assert.deepEqual(update.allowedMentions, { parse: [] });
    assert.match(evidencePanelText(update), /\*\*1 evidência\*\*/);
    assert.equal(
      update.components[0].toJSON().components.some(
        ({ type }) => type === ComponentType.ActionRow,
      ),
      false,
    );
    assert.equal(f.store.getReportById(context.reportId).evidenceState, "FINALIZED");
    assert.equal(
      f.store.getEvidenceSyncOutboxEntry(context.reportId).evidenceState,
      "FINALIZED",
    );
  } finally { f.close(); }
});

test("finalização V2 usa plural para múltiplas evidências", async () => {
  const f = fixture();
  try {
    addLink(f.store);
    addLink(f.store, {
      sourceMessageId: "message-link-2",
      evidenceUrl: "https://example.com/proof-2",
    });
    const h = finalizeInteraction();
    await handleDenunciaEvidenceFinalizeButton(h.interaction, {
      evidenceStore: f.store,
      assignmentStore: assignmentStore(),
    });
    assert.match(evidencePanelText(h.updates[0]), /\*\*2 evidências\*\*/);
  } finally { f.close(); }
});

test("zero evidências mantém COLLECTING V2 e o botão disponível", async () => {
  const f = fixture();
  try {
    const h = finalizeInteraction();
    const originalComponents = h.message.components;
    await handleDenunciaEvidenceFinalizeButton(h.interaction, {
      evidenceStore: f.store,
      assignmentStore: assignmentStore(),
    });
    assert.equal(h.updates.length, 0);
    assert.equal(h.replies.length, 1);
    assert.equal(h.replies[0].flags, MessageFlags.Ephemeral);
    assert.match(h.replies[0].content, /Nenhuma prova foi enviada/);
    assert.equal(f.store.getReportById(context.reportId).evidenceState, "COLLECTING");
    assert.equal(h.message.components, originalComponents);
  } finally { f.close(); }
});

test("outro usuário não altera estado nem painel de evidências", async () => {
  const f = fixture();
  try {
    addLink(f.store);
    const h = finalizeInteraction({ userId: "other-user" });
    await handleDenunciaEvidenceFinalizeButton(h.interaction, {
      evidenceStore: f.store,
      assignmentStore: assignmentStore(),
    });
    assert.equal(h.updates.length, 0);
    assert.equal(h.replies.length, 1);
    assert.equal(f.store.getReportById(context.reportId).evidenceState, "COLLECTING");
  } finally { f.close(); }
});

test("clique após FINALIZED preserva resposta idempotente existente", async () => {
  const f = fixture();
  try {
    addLink(f.store);
    assert.equal(f.store.finalize(context).kind, "finalized");
    const h = finalizeInteraction();
    await handleDenunciaEvidenceFinalizeButton(h.interaction, {
      evidenceStore: f.store,
      assignmentStore: assignmentStore(),
    });
    assert.equal(h.updates.length, 0);
    assert.equal(h.replies.length, 1);
    assert.match(h.replies[0].content, /já foi finalizado ou não está disponível/);
    assert.equal(f.store.getReportById(context.reportId).evidenceState, "FINALIZED");
  } finally { f.close(); }
});

test("painel V1 histórico converte atomicamente para FINALIZED V2", async () => {
  const f = fixture();
  try {
    addLink(f.store);
    const h = finalizeInteraction({ legacy: true });
    await handleDenunciaEvidenceFinalizeButton(h.interaction, {
      evidenceStore: f.store,
      assignmentStore: assignmentStore(),
    });
    assert.equal(h.updates.length, 1);
    assert.equal(h.updates[0].flags, MessageFlags.IsComponentsV2);
    assert.equal(h.updates[0].content, null);
    assert.deepEqual(h.updates[0].embeds, []);
    assert.notDeepEqual(h.updates[0].components, []);
    assert.match(evidencePanelText(h.updates[0]), /Provas finalizadas/);
  } finally { f.close(); }
});

test("falha no update mantém SQLite/outbox FINALIZED e painel visual anterior", async () => {
  const f = fixture();
  try {
    addLink(f.store);
    const editFailure = new Error("Discord indisponível");
    const h = finalizeInteraction({ updateError: editFailure });
    const originalComponents = h.message.components;
    await assert.rejects(
      handleDenunciaEvidenceFinalizeButton(h.interaction, {
        evidenceStore: f.store,
        assignmentStore: assignmentStore(),
      }),
      editFailure,
    );
    assert.equal(h.updates.length, 1);
    assert.equal(f.store.getReportById(context.reportId).evidenceState, "FINALIZED");
    assert.equal(
      f.store.getEvidenceSyncOutboxEntry(context.reportId).evidenceState,
      "FINALIZED",
    );
    assert.equal(h.message.components, originalComponents);
  } finally { f.close(); }
});

test("23. ticket não-denúncia mantém o fluxo normal e não captura", () => {
  const f = fixture();
  try {
    const result = collectEvidenceForMessage(message({ attachments: [imageAttachment()] }), {
      evidenceStore: f.store,
      assignmentStore: assignmentStore(assignment({ ticketType: "suporte", denunciaReportId: null })),
    });
    assert.equal(result.handled, false);
    assert.equal(f.store.countEvidence(context.reportId), 0);
  } finally { f.close(); }
});

test("URLs assinadas/complexas não são semanticamente reescritas", () => {
  const signed = "https://cdn.example/file?a=1&signature=A%2FB%3D";
  assert.deepEqual(extractHttpUrls(`${signed}.`), [signed]);
});

for (const [label, contentType, name] of [
  ["PNG", "image/png", "proof.png"],
  ["JPEG", "image/jpeg", "proof.jpg"],
  ["GIF", "image/gif", "proof.gif"],
  ["WebP", "image/webp", "proof.webp"],
]) {
  test(`attachment ${label} com MIME compativel e aceito`, () => {
    const f = fixture();
    try {
      const attachment = imageAttachment({ contentType, name });
      assert.equal(isSupportedImageAttachment(attachment), true);
      const result = collectEvidenceForMessage(message({ attachments: [attachment] }), {
        evidenceStore: f.store, assignmentStore: assignmentStore(),
      });
      assert.equal(result.inserted, 1);
      assert.equal(result.unsupportedAttachmentRejected, false);
      assert.equal(f.store.countEvidence(context.reportId), 1);
    } finally { f.close(); }
  });
}

test("attachment PDF e rejeitado, nao incrementa count e nao permite FINALIZED", () => {
  const f = fixture();
  try {
    const attachment = imageAttachment({
      name: "document.pdf",
      contentType: "application/pdf",
    });
    assert.equal(isSupportedImageAttachment(attachment), false);
    const result = collectEvidenceForMessage(message({ attachments: [attachment] }), {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(result.inserted, 0);
    assert.equal(result.unsupportedAttachmentRejected, true);
    assert.equal(f.store.countEvidence(context.reportId), 0);
    assert.deepEqual(f.store.finalize(context), { kind: "no_evidence" });
    assert.equal(f.store.getReportById(context.reportId).evidenceState, "COLLECTING");
  } finally { f.close(); }
});

test("ZIP, TXT e attachment sem MIME sao rejeitados", () => {
  const f = fixture();
  try {
    const result = collectEvidenceForMessage(message({ attachments: [
      imageAttachment({ id: "zip", name: "files.zip", contentType: "application/zip" }),
      imageAttachment({ id: "txt", name: "notes.txt", contentType: "text/plain" }),
      imageAttachment({ id: "unknown", name: "proof.png", contentType: null }),
    ] }), {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(result.inserted, 0);
    assert.equal(result.unsupportedAttachmentRejected, true);
    assert.equal(f.store.countEvidence(context.reportId), 0);
  } finally { f.close(); }
});

test("link HTTP continua sendo aceito", () => {
  const f = fixture();
  try {
    const result = collectEvidenceForMessage(message({ content: "http://example.test/proof" }), {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(result.inserted, 1);
    assert.equal(f.store.listEvidence(context.reportId)[0].evidenceType, "LINK");
  } finally { f.close(); }
});

test("attachments invalidos geram uma unica orientacao sem spam", async () => {
  const f = fixture();
  try {
    const replies = [];
    const discordMessage = {
      id: "message-invalid",
      channelId: context.ticketChannelId,
      guildId: context.guildId,
      author: { id: context.authorId },
      content: "",
      attachments: new Map([
        ["pdf", imageAttachment({ id: "pdf", name: "document.pdf", contentType: "application/pdf" })],
        ["txt", imageAttachment({ id: "txt", name: "notes.txt", contentType: "text/plain" })],
        ["video", imageAttachment({ id: "video", name: "clip.mp4", contentType: "video/mp4" })],
      ]),
      async reply(content) { replies.push(content); },
    };
    await handleDenunciaEvidenceMessage(discordMessage, {
      evidenceStore: f.store, assignmentStore: assignmentStore(),
    });
    assert.equal(replies.length, 1);
    assert.match(replies[0], /tipo de arquivo n.o . aceito/i);
    assert.match(replies[0], /envie um link/i);
    assert.equal(f.store.countEvidence(context.reportId), 0);
  } finally { f.close(); }
});
