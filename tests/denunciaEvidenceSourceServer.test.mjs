import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDenunciaEvidenceStore } from "../dist/data/denunciaEvidenceStore.js";
import {
  createDenunciaEvidenceSourceServer,
  isAllowedDiscordAttachmentUrl,
  startDenunciaEvidenceSourceServer,
  stopDenunciaEvidenceSourceServer,
  streamWebBodyWithLimit,
} from "../dist/services/denunciaEvidenceSourceServer.js";

const secret = "source-secret";
const reportId = "22a1e7b8-5dd8-4f98-834f-dbc94585771c";
const context = {
  reportId,
  ticketChannelId: "channel-1",
  guildId: "guild-1",
  authorId: "author-1",
  involved: "123 / Jogador",
  approximateDate: "10/09/2026 por volta das 22h",
  description: "Descrição clara do ocorrido",
};
const discordUrl = "https://cdn.discordapp.com/attachments/123/456/prova.png?ex=abc";

function logger() {
  const entries = [];
  return {
    entries,
    log(message, metadata) { entries.push({ level: "log", message, metadata }); },
    warn(message, metadata) { entries.push({ level: "warn", message, metadata }); },
    error(message, metadata) { entries.push({ level: "error", message, metadata }); },
  };
}

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "evidence-source-"));
  const path = join(directory, "test.sqlite");
  const store = createDenunciaEvidenceStore(path);
  store.registerReport(context);
  return { directory, path, store, close() { store.close(); rmSync(directory, { recursive: true, force: true }); } };
}

function addLink(store, ctx = context) {
  store.addEvidence(ctx, [{ sourceMessageId: `link-${ctx.reportId}`, evidenceType: "LINK", evidenceUrl: "https://medal.tv/clip/abc" }]);
  return store.listEvidence(ctx.reportId).at(-1);
}

function addAttachment(store, overrides = {}, ctx = context) {
  store.addEvidence(ctx, [{
    sourceMessageId: `attachment-${ctx.reportId}`,
    sourceAttachmentId: `source-${ctx.reportId}`,
    evidenceType: "ATTACHMENT",
    evidenceUrl: discordUrl,
    filename: "prova.png",
    contentType: "image/png",
    sizeBytes: 4,
    ...overrides,
  }]);
  return store.listEvidence(ctx.reportId).at(-1);
}

function finalize(store, ctx = context) { assert.equal(store.finalize(ctx).kind, "finalized"); }
function auth(value = secret) { return { "X-Bridge-Secret": value }; }

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("bad_address");
  return `http://127.0.0.1:${address.port}`;
}

async function close(server) { await new Promise((resolve) => server.close(resolve)); }

async function withServer(f, options, action) {
  const server = createDenunciaEvidenceSourceServer({ secret, store: f.store, logger: logger(), ...options });
  const baseUrl = await listen(server);
  try { await action(baseUrl, server); }
  finally { if (server.listening) await close(server); }
}

function upstream(chunks, headers = {}) {
  return new Response(new ReadableStream({
    pull(controller) {
      const value = chunks.shift();
      if (value) controller.enqueue(Uint8Array.from(value));
      else controller.close();
    },
  }), { status: 200, headers: { "Content-Type": "image/png", ...headers } });
}

test("1-5. autenticação, parâmetros, inexistente e COLLECTING", async () => {
  const f = fixture();
  try {
    await withServer(f, {}, async (base) => {
      const endpoint = `${base}/internal/denuncias/${reportId}/evidence`;
      assert.equal((await fetch(endpoint)).status, 401);
      assert.equal((await fetch(endpoint, { headers: auth("wrong") })).status, 401);
      assert.equal((await fetch(`${base}/internal/denuncias/invalid/evidence`, { headers: auth() })).status, 400);
      assert.equal((await fetch(`${base}/internal/denuncias/32a1e7b8-5dd8-4f98-834f-dbc94585771c/evidence`, { headers: auth() })).status, 404);
      const collecting = await fetch(endpoint, { headers: auth() });
      assert.equal(collecting.status, 409);
      assert.deepEqual(await collecting.json(), { error: "evidence_not_finalized" });
    });
  } finally { f.close(); }
});

test("6-11 e 26. listagem finalizada, mínima, ordenada e determinística", async () => {
  const f = fixture();
  try {
    const link = addLink(f.store);
    const attachment = addAttachment(f.store);
    finalize(f.store);
    await withServer(f, {}, async (base) => {
      const endpoint = `${base}/internal/denuncias/${reportId}/evidence`;
      const first = await (await fetch(endpoint, { headers: auth() })).json();
      const second = await (await fetch(endpoint, { headers: auth() })).json();
      assert.deepEqual(second, first);
      assert.equal(first.evidenceState, "FINALIZED");
      assert.equal(first.evidenceCount, first.items.length);
      assert.deepEqual(first.items.map((item) => item.evidenceId), [String(link.evidenceId), String(attachment.evidenceId)]);
      assert.equal(first.items[0].url, "https://medal.tv/clip/abc");
      assert.equal("url" in first.items[1], false);
      assert.equal("sourceMessageId" in first.items[1], false);
      assert.equal(first.items[1].downloadPath, `/internal/denuncias/${reportId}/evidence/${attachment.evidenceId}/file`);
    });
  } finally { f.close(); }
});

test("12-16. ownership, tipo, existência, tamanho e MIME são validados", async () => {
  const f = fixture();
  try {
    const link = addLink(f.store);
    const attachment = addAttachment(f.store);
    finalize(f.store);
    const other = { ...context, reportId: "32a1e7b8-5dd8-4f98-834f-dbc94585771c", ticketChannelId: "channel-2" };
    f.store.registerReport(other);
    const foreign = addAttachment(f.store, {}, other);
    finalize(f.store, other);
    await withServer(f, {}, async (base) => {
      const prefix = `${base}/internal/denuncias/${reportId}/evidence`;
      assert.equal((await fetch(`${prefix}/${foreign.evidenceId}/file`, { headers: auth() })).status, 404);
      assert.equal((await fetch(`${prefix}/${link.evidenceId}/file`, { headers: auth() })).status, 409);
      assert.equal((await fetch(`${prefix}/999999/file`, { headers: auth() })).status, 404);
      assert.ok(attachment.evidenceId);
    });
  } finally { f.close(); }

  for (const [overrides, status] of [[{ sizeBytes: 26 * 1024 * 1024 }, 413], [{ contentType: "video/mp4", filename: "x.mp4" }, 409]]) {
    const itemFixture = fixture();
    try {
      const item = addAttachment(itemFixture.store, overrides);
      finalize(itemFixture.store);
      let called = false;
      await withServer(itemFixture, { fetch: async () => { called = true; return upstream([[1]]); } }, async (base) => {
        const response = await fetch(`${base}/internal/denuncias/${reportId}/evidence/${item.evidenceId}/file`, { headers: auth() });
        assert.equal(response.status, status);
        assert.equal(called, false);
      });
    } finally { itemFixture.close(); }
  }
});

test("17 e 21-23. URL persistida é streamed em chunks e Content-Disposition é seguro", async () => {
  const f = fixture();
  try {
    const unsafeFilename = `../../secret${String.fromCharCode(13, 10)}X-Test: yes.png`;
    const item = addAttachment(f.store, { filename: unsafeFilename });
    finalize(f.store);
    let fetchedUrl;
    let redirect;
    await withServer(f, { fetch: async (url, options) => {
      fetchedUrl = url;
      redirect = options.redirect;
      return upstream([[1, 2], [3, 4]], { "Content-Length": "4" });
    } }, async (base) => {
      const response = await fetch(`${base}/internal/denuncias/${reportId}/evidence/${item.evidenceId}/file?url=http://127.0.0.1`, { headers: auth() });
      assert.equal(response.status, 200);
      assert.equal(fetchedUrl, discordUrl);
      assert.equal(redirect, "manual");
      assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3, 4]);
      const disposition = response.headers.get("content-disposition");
      assert.equal(disposition.includes(".."), false);
      assert.equal(disposition.includes("/"), false);
      assert.equal(disposition.includes("X-Test:"), false);
    });

    const writes = [];
    const body = new ReadableStream({ start(controller) { controller.enqueue(Uint8Array.from([1])); controller.enqueue(Uint8Array.from([2])); controller.close(); } });
    assert.equal(await streamWebBodyWithLimit(body, { destroyed: false, write(value) { writes.push([...value]); return true; }, destroy() {} }, 10), 2);
    assert.deepEqual(writes, [[1], [2]]);
  } finally { f.close(); }
});

test("18-20. esquemas, redes privadas e redirect privado são bloqueados", async () => {
  for (const url of ["file:///tmp/a.png", "http://127.0.0.1/a.png", "http://10.0.0.1/a.png", "https://example.com/a.png"]) {
    assert.equal(isAllowedDiscordAttachmentUrl(url), false);
  }
  assert.equal(isAllowedDiscordAttachmentUrl(discordUrl), true);

  for (const storedUrl of ["file:///tmp/a.png", "http://127.0.0.1/a.png"]) {
    const f = fixture();
    try {
      const item = addAttachment(f.store, { evidenceUrl: storedUrl });
      finalize(f.store);
      let calls = 0;
      await withServer(f, { fetch: async () => { calls += 1; return upstream([[1]]); } }, async (base) => {
        assert.equal((await fetch(`${base}/internal/denuncias/${reportId}/evidence/${item.evidenceId}/file`, { headers: auth() })).status, 502);
        assert.equal(calls, 0);
      });
    } finally { f.close(); }
  }

  const f = fixture();
  try {
    const item = addAttachment(f.store);
    finalize(f.store);
    let calls = 0;
    await withServer(f, { fetch: async () => { calls += 1; return new Response(null, { status: 302, headers: { Location: "http://192.168.1.1/private" } }); } }, async (base) => {
      assert.equal((await fetch(`${base}/internal/denuncias/${reportId}/evidence/${item.evidenceId}/file`, { headers: auth() })).status, 502);
      assert.equal(calls, 1);
    });
  } finally { f.close(); }
});

test("24-25. falha upstream vira 502 e excesso real aborta o stream", async () => {
  const failed = fixture();
  try {
    const item = addAttachment(failed.store);
    finalize(failed.store);
    const sourceLogger = logger();
    await withServer(failed, { logger: sourceLogger, fetch: async () => { throw new Error(`private ${secret} ${discordUrl}`); } }, async (base) => {
      const response = await fetch(`${base}/internal/denuncias/${reportId}/evidence/${item.evidenceId}/file`, { headers: auth() });
      assert.equal(response.status, 502);
      assert.deepEqual(await response.json(), { error: "upstream_unavailable" });
    });
    const serializedLogs = JSON.stringify(sourceLogger.entries);
    assert.equal(serializedLogs.includes(secret), false);
    assert.equal(serializedLogs.includes(discordUrl), false);
    assert.equal(serializedLogs.includes("prova.png"), false);
  } finally { failed.close(); }

  const excessive = fixture();
  try {
    const item = addAttachment(excessive.store, { sizeBytes: 1 });
    finalize(excessive.store);
    const sourceLogger = logger();
    const server = createDenunciaEvidenceSourceServer({ secret, store: excessive.store, logger: sourceLogger, maxFileBytes: 5, fetch: async () => upstream([[1, 2, 3], [4, 5, 6]]) });
    const base = await listen(server);
    try {
      await assert.rejects(async () => {
        const response = await fetch(`${base}/internal/denuncias/${reportId}/evidence/${item.evidenceId}/file`, { headers: auth() });
        await response.arrayBuffer();
      });
      assert.equal(sourceLogger.entries.some((entry) => entry.metadata?.code === "evidence_too_large"), true);
    } finally { if (server.listening) await close(server); }
  } finally { excessive.close(); }
});

test("27. restart preserva IDs e ordem da listagem", () => {
  const f = fixture();
  addLink(f.store);
  addAttachment(f.store);
  finalize(f.store);
  const before = f.store.listEvidence(reportId).map((item) => item.evidenceId);
  f.store.close();
  const reopened = createDenunciaEvidenceStore(f.path);
  try {
    assert.equal(reopened.getReportById(reportId).evidenceState, "FINALIZED");
    assert.deepEqual(reopened.listEvidence(reportId).map((item) => item.evidenceId), before);
  } finally { reopened.close(); rmSync(f.directory, { recursive: true, force: true }); }
});

test("28-30. bind localhost, falha de bind e shutdown seguro", async () => {
  assert.equal(await startDenunciaEvidenceSourceServer({ host: "0.0.0.0", port: 3744, secret, logger: logger() }), undefined);
  const occupied = createServer();
  occupied.listen(0, "127.0.0.1");
  await once(occupied, "listening");
  const occupiedAddress = occupied.address();
  if (!occupiedAddress || typeof occupiedAddress === "string") throw new Error("bad_address");
  assert.equal(await startDenunciaEvidenceSourceServer({ host: "127.0.0.1", port: occupiedAddress.port, secret, logger: logger() }), undefined);
  await close(occupied);

  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const probeAddress = probe.address();
  if (!probeAddress || typeof probeAddress === "string") throw new Error("bad_address");
  const port = probeAddress.port;
  await close(probe);
  const server = await startDenunciaEvidenceSourceServer({ host: "127.0.0.1", port, secret, logger: logger() });
  assert.ok(server?.listening);
  assert.equal(server.address().address, "127.0.0.1");
  const duplicate = await startDenunciaEvidenceSourceServer({ host: "127.0.0.1", port, secret, logger: logger() });
  assert.equal(duplicate, server);
  await stopDenunciaEvidenceSourceServer(server, 50);
  assert.equal(server.listening, false);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/internal/denuncias/${reportId}/evidence`, { headers: auth() }));
});

test("31-32. closeTicket não mudou e não há envio automático", () => {
  const closeSource = readFileSync(join(process.cwd(), "src", "handlers", "closeTicket.ts"), "utf8");
  const handlerSource = readFileSync(join(process.cwd(), "src", "handlers", "denunciaEvidenceHandler.ts"), "utf8");
  assert.equal(closeSource.includes("denunciaEvidenceStore"), false);
  assert.equal(closeSource.includes("evidenceState"), false);
  assert.equal(handlerSource.includes("denunciaEvidenceSourceServer"), false);
  assert.equal(handlerSource.includes("sendDenunciaEvidence"), false);
});
