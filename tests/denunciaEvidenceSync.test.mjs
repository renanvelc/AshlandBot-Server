import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDenunciaEvidenceStore } from "../dist/data/denunciaEvidenceStore.js";
import {
  sendDenunciaEvidenceState,
} from "../dist/services/denunciaEvidenceSyncService.js";
import {
  createDenunciaEvidenceSyncWorker,
} from "../dist/services/denunciaEvidenceSyncWorker.js";

const context = {
  reportId: "report-sync-1",
  ticketChannelId: "channel-1",
  guildId: "guild-1",
  authorId: "author-1",
  involved: "123 / Jogador",
  approximateDate: "10/09/2026 por volta das 22h",
  description: "Descrição clara do ocorrido",
};
const secret = "segredo-que-nao-pode-vazar";

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "ashland-evidence-sync-"));
  const path = join(directory, "test.sqlite");
  const store = createDenunciaEvidenceStore(path);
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

function addLink(store, suffix = "1") {
  return store.addEvidence(context, [{
    sourceMessageId: `message-${suffix}`,
    evidenceType: "LINK",
    evidenceUrl: `https://example.test/prova-${suffix}`,
  }]);
}

function response(status, body = "") {
  return new Response(body, { status });
}

function logger() {
  const entries = [];
  return {
    entries,
    log(message, metadata) { entries.push({ level: "log", message, metadata }); },
    warn(message, metadata) { entries.push({ level: "warn", message, metadata }); },
    error(message, metadata) { entries.push({ level: "error", message, metadata }); },
  };
}

function workerFor(store, send, options = {}) {
  return createDenunciaEvidenceSyncWorker({ store, send, logger: logger(), ...options });
}

test("1-4. criação e provas coalescem a outbox persistida, inclusive link", () => {
  const f = fixture();
  try {
    f.store.registerReport(context);
    let entry = f.store.getEvidenceSyncOutboxEntry(context.reportId);
    assert.equal(entry.evidenceState, "COLLECTING");
    assert.equal(entry.evidenceCount, 0);
    const initialVersion = entry.version;

    addLink(f.store, "1");
    entry = f.store.getEvidenceSyncOutboxEntry(context.reportId);
    assert.equal(entry.evidenceCount, 1);
    assert.ok(entry.version > initialVersion);

    addLink(f.store, "2");
    entry = f.store.getEvidenceSyncOutboxEntry(context.reportId);
    assert.equal(entry.evidenceCount, 2);
    assert.equal(f.store.listEligibleEvidenceSyncEntries(new Date().toISOString()).length, 1);
  } finally { f.close(); }
});

test("5-6. FINALIZED substitui pendência e nunca regride para COLLECTING", () => {
  const f = fixture();
  try {
    f.store.registerReport(context);
    addLink(f.store);
    const result = f.store.finalize(context);
    assert.equal(result.kind, "finalized");
    const finalized = f.store.getEvidenceSyncOutboxEntry(context.reportId);
    assert.equal(finalized.evidenceState, "FINALIZED");
    assert.equal(finalized.evidenceCount, 1);
    assert.equal(finalized.finalizedAt, result.finalizedAt);

    f.store.registerReport(context);
    assert.equal(f.store.getEvidenceSyncOutboxEntry(context.reportId).evidenceState, "FINALIZED");
    assert.equal(addLink(f.store, "late").kind, "ignored");
    assert.equal(f.store.getEvidenceSyncOutboxEntry(context.reportId).evidenceState, "FINALIZED");
  } finally { f.close(); }
});

test("7-8 e 26. HTTP envia somente estado/count/timestamps e secret no header", async () => {
  let requestUrl;
  let requestOptions;
  const input = {
    reportId: "report-sync-1",
    evidenceState: "FINALIZED",
    evidenceCount: 2,
    finalizedAt: "2026-09-11T15:31:00.000Z",
    updatedAt: "2026-09-11T15:31:00.000Z",
  };
  const result = await sendDenunciaEvidenceState(input, {
    url: "http://127.0.0.1:3742/",
    secret,
    fetch: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return response(200);
    },
  });
  assert.equal(result.kind, "synced");
  assert.equal(requestUrl, "http://127.0.0.1:3742/internal/denuncias/report-sync-1/evidence/state");
  assert.equal(requestOptions.headers["X-Bridge-Secret"], secret);
  assert.equal(requestOptions.headers["Content-Type"], "application/json; charset=utf-8");
  assert.deepEqual(JSON.parse(requestOptions.body), {
    evidenceState: "FINALIZED",
    evidenceCount: 2,
    finalizedAt: "2026-09-11T15:31:00.000Z",
    updatedAt: "2026-09-11T15:31:00.000Z",
  });
  assert.equal(requestOptions.body.includes("url"), false);
  assert.equal(requestOptions.body.includes("filename"), false);
});

test("9-13. 200 conclui; 404, 500, rede e timeout são retryable", async () => {
  const input = {
    reportId: "report-sync-1", evidenceState: "COLLECTING", evidenceCount: 0,
    finalizedAt: null, updatedAt: "2026-09-11T15:30:00.000Z",
  };
  for (const scenario of [
    { status: 404, code: "not_found" },
    { status: 500, code: "server_error" },
  ]) {
    const result = await sendDenunciaEvidenceState(input, {
      url: "http://127.0.0.1:3742", secret,
      fetch: async () => response(scenario.status),
    });
    assert.deepEqual(result, { kind: "retryable", code: scenario.code, status: scenario.status });
  }
  assert.deepEqual(await sendDenunciaEvidenceState(input, {
    url: "http://127.0.0.1:3742", secret,
    fetch: async () => { throw new TypeError(`offline ${secret}`); },
  }), { kind: "retryable", code: "network_error" });
  assert.deepEqual(await sendDenunciaEvidenceState(input, {
    url: "http://127.0.0.1:3742", secret, timeoutMs: 5,
    fetch: async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    }),
  }), { kind: "retryable", code: "timeout" });
});

test("14-16. 401, 400 e invalid_evidence_transition são permanentes", async () => {
  const input = {
    reportId: "report-sync-1", evidenceState: "COLLECTING", evidenceCount: 0,
    finalizedAt: null, updatedAt: "2026-09-11T15:30:00.000Z",
  };
  const cases = [
    [401, "", "unauthorized"],
    [400, "", "invalid_payload"],
    [409, JSON.stringify({ status: "invalid_evidence_transition" }), "invalid_evidence_transition"],
  ];
  for (const [status, body, code] of cases) {
    const result = await sendDenunciaEvidenceState(input, {
      url: "http://127.0.0.1:3742", secret,
      fetch: async () => response(status, body),
    });
    assert.deepEqual(result, { kind: "permanent", code, status });
  }
});

test("9-16. worker persiste sucesso, retry e falha permanente", async () => {
  const f = fixture();
  try {
    f.store.registerReport(context);
    await workerFor(f.store, async () => ({ kind: "retryable", code: "not_found", status: 404 }), {
      now: () => new Date("2026-09-11T15:30:00.000Z"),
    }).runOnce();
    let entry = f.store.getEvidenceSyncOutboxEntry(context.reportId);
    assert.equal(entry.syncStatus, "PENDING");
    assert.equal(entry.attemptCount, 1);

    f.store.markEvidenceSyncRetry(context.reportId, entry.version, 1, "2020-01-01T00:00:00.000Z", "not_found");
    await workerFor(f.store, async () => ({ kind: "permanent", code: "unauthorized", status: 401 })).runOnce();
    entry = f.store.getEvidenceSyncOutboxEntry(context.reportId);
    assert.equal(entry.syncStatus, "PERMANENT_FAILURE");
    assert.equal(entry.lastErrorCode, "unauthorized");

    addLink(f.store);
    await workerFor(f.store, async () => ({ kind: "synced", status: 200 })).runOnce();
    assert.equal(f.store.getEvidenceSyncOutboxEntry(context.reportId), undefined);
  } finally { f.close(); }
});

test("17. start executa tentativa imediata e start repetido não duplica timer", async () => {
  const f = fixture();
  try {
    f.store.registerReport(context);
    let calls = 0;
    const worker = workerFor(f.store, async () => {
      calls += 1;
      return { kind: "synced", status: 200 };
    }, { intervalMs: 60_000 });
    worker.start();
    worker.start();
    await new Promise((resolve) => setImmediate(resolve));
    worker.stop();
    assert.equal(calls, 1);
  } finally { f.close(); }
});

test("18. worker impede execuções sobrepostas", async () => {
  const f = fixture();
  try {
    f.store.registerReport(context);
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const worker = workerFor(f.store, async () => {
      await pending;
      return { kind: "synced", status: 200 };
    });
    const first = worker.runOnce();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(await worker.runOnce(), false);
    release();
    assert.equal(await first, true);
  } finally { f.close(); }
});

test("19-20. retry posterior e restart preservam a pendência", async () => {
  const f = fixture();
  f.store.registerReport(context);
  const initial = f.store.getEvidenceSyncOutboxEntry(context.reportId);
  f.store.markEvidenceSyncRetry(context.reportId, initial.version, 1, "2020-01-01T00:00:00.000Z", "server_error");
  f.store.close();
  const reopened = createDenunciaEvidenceStore(f.path);
  try {
    assert.equal(reopened.getEvidenceSyncOutboxEntry(context.reportId).attemptCount, 1);
    await workerFor(reopened, async () => ({ kind: "synced", status: 200 })).runOnce();
    assert.equal(reopened.getEvidenceSyncOutboxEntry(context.reportId), undefined);
  } finally {
    reopened.close();
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("21. CAS antigo não apaga versão nova", () => {
  const f = fixture();
  try {
    f.store.registerReport(context);
    const old = f.store.getEvidenceSyncOutboxEntry(context.reportId);
    addLink(f.store);
    assert.equal(f.store.markEvidenceSyncSucceeded(context.reportId, old.version), false);
    assert.equal(f.store.getEvidenceSyncOutboxEntry(context.reportId).evidenceCount, 1);
  } finally { f.close(); }
});

test("22. alteração durante request preserva o estado novo", async () => {
  const f = fixture();
  try {
    f.store.registerReport(context);
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const worker = workerFor(f.store, async () => {
      await pending;
      return { kind: "synced", status: 200 };
    });
    const request = worker.runOnce();
    await new Promise((resolve) => setImmediate(resolve));
    addLink(f.store);
    release();
    await request;
    const entry = f.store.getEvidenceSyncOutboxEntry(context.reportId);
    assert.equal(entry.evidenceCount, 1);
    assert.equal(entry.syncStatus, "PENDING");
  } finally { f.close(); }
});

test("23. FINALIZED local permanece salvo mesmo com bridge offline", async () => {
  const f = fixture();
  try {
    f.store.registerReport(context);
    addLink(f.store);
    assert.equal(f.store.finalize(context).kind, "finalized");
    await workerFor(f.store, async () => ({ kind: "retryable", code: "network_error" })).runOnce();
    assert.equal(f.store.getReportById(context.reportId).evidenceState, "FINALIZED");
    assert.equal(f.store.getEvidenceSyncOutboxEntry(context.reportId).syncStatus, "PENDING");
  } finally { f.close(); }
});

test("24-25. closeTicket não possui bloqueio por estado de provas nem por contagem", () => {
  const source = readFileSync(join(process.cwd(), "src", "handlers", "closeTicket.ts"), "utf8");
  assert.equal(source.includes("denunciaEvidenceStore"), false);
  assert.equal(source.includes("evidenceState"), false);
  assert.equal(source.includes("evidenceCount"), false);
});

test("27. logs do worker são sanitizados", async () => {
  const f = fixture();
  try {
    f.store.registerReport(context);
    addLink(f.store);
    const safeLogger = logger();
    const worker = createDenunciaEvidenceSyncWorker({
      store: f.store,
      logger: safeLogger,
      send: async () => ({ kind: "retryable", code: "network_error" }),
    });
    await worker.runOnce();
    const serialized = JSON.stringify(safeLogger.entries);
    assert.equal(serialized.includes(secret), false);
    assert.equal(serialized.includes("https://"), false);
    assert.equal(serialized.includes("prova-1"), false);
  } finally { f.close(); }
});
