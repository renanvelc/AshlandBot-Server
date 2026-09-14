import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDenunciaAccusedIdentityPayload,
  bridgeCreatedTicket,
  sendDenunciaToBridge,
  syncDenunciaAccusedIdentity,
} from "../dist/services/denunciasBridgeService.js";

const secret = "segredo-super-reservado";
const fixedDate = new Date("2026-09-11T15:30:00.000Z");

function createInput(overrides = {}) {
  return {
    ticketType: "denuncia",
    reportId: "22a1e7b8-5dd8-4f98-834f-dbc94585771c",
    guildId: "guild-1",
    ticketChannelId: "ticket-1",
    authorId: "author-1",
    authorDisplayName: "José da Silva",
    involved: "123 / João",
    approximateDate: "10/09/2026 às 22h",
    description: "Denúncia com comunicação e evidências",
    evidence: "https://example.test/prova-áudio",
    ...overrides,
  };
}

function createLogger() {
  const entries = [];
  return {
    entries,
    log(message, metadata) {
      entries.push({ level: "log", message, metadata });
    },
    warn(message, metadata) {
      entries.push({ level: "warn", message, metadata });
    },
    error(message, metadata) {
      entries.push({ level: "error", message, metadata });
    },
  };
}

function response(status, body) {
  return new Response(body, { status });
}

test("ticket que não é denúncia não chama o bridge", async () => {
  let fetchCalled = false;

  const result = await bridgeCreatedTicket(createInput({ ticketType: "suporte" }), {
    fetch: async () => {
      fetchCalled = true;
      return response(201, "published");
    },
    url: "http://127.0.0.1:3742",
    secret,
  });

  assert.deepEqual(result, { kind: "skipped" });
  assert.equal(fetchCalled, false);
});

test("denúncia envia payload, segredo e texto UTF-8 corretos", async () => {
  let requestUrl;
  let requestOptions;

  const result = await bridgeCreatedTicket(createInput(), {
    fetch: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return response(201, "published");
    },
    logger: createLogger(),
    now: () => fixedDate,
    url: "http://127.0.0.1:3742/",
    secret,
  });

  assert.deepEqual(result, { kind: "published", status: 201 });
  assert.equal(requestUrl, "http://127.0.0.1:3742/internal/denuncias");
  assert.equal(requestOptions.method, "POST");
  assert.equal(requestOptions.headers["X-Bridge-Secret"], secret);
  assert.equal(
    requestOptions.headers["Content-Type"],
    "application/json; charset=utf-8",
  );
  assert.deepEqual(JSON.parse(requestOptions.body), {
    reportId: "22a1e7b8-5dd8-4f98-834f-dbc94585771c",
    guildId: "guild-1",
    ticketChannelId: "ticket-1",
    authorId: "author-1",
    authorDisplayName: "José da Silva",
    involved: "123 / João",
    approximateDate: "10/09/2026 às 22h",
    description: "Denúncia com comunicação e evidências",
    evidence: "https://example.test/prova-áudio",
    createdAt: "2026-09-11T15:30:00.000Z",
  });
});

test("denúncia nova envia payload válido sem evidence textual", async () => {
  let requestBody;
  const input = createInput();
  delete input.evidence;

  const result = await bridgeCreatedTicket(input, {
    fetch: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return response(201, "published");
    },
    logger: createLogger(),
    now: () => fixedDate,
    url: "http://127.0.0.1:3742",
    secret,
  });

  assert.deepEqual(result, { kind: "published", status: 201 });
  assert.equal(Object.hasOwn(requestBody, "evidence"), false);
});

for (const scenario of [
  { status: 200, body: "already_processed", kind: "already_processed" },
  { status: 202, body: "processing", kind: "processing" },
  {
    status: 500,
    body: "published_without_thread",
    kind: "published_without_thread",
  },
]) {
  test(`${scenario.status} ${scenario.body} é tratado sem lançar`, async () => {
    const result = await sendDenunciaToBridge(createInput(), {
      fetch: async () => response(scenario.status, scenario.body),
      logger: createLogger(),
      url: "http://127.0.0.1:3742",
      secret,
    });

    assert.deepEqual(result, {
      kind: scenario.kind,
      status: scenario.status,
    });
  });
}

test("bridge offline retorna falha tratada e não quebra o fluxo", async () => {
  const result = await sendDenunciaToBridge(createInput(), {
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
    logger: createLogger(),
    url: "http://127.0.0.1:3742",
    secret,
  });

  assert.deepEqual(result, { kind: "unavailable" });
});

test("timeout aborta a chamada e retorna falha tratada", async () => {
  const result = await sendDenunciaToBridge(createInput(), {
    fetch: async (_url, options) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      }),
    logger: createLogger(),
    timeoutMs: 10,
    url: "http://127.0.0.1:3742",
    secret,
  });

  assert.deepEqual(result, { kind: "timeout" });
});

test("resposta inválida retorna falha tratada", async () => {
  const logger = createLogger();
  const result = await sendDenunciaToBridge(createInput(), {
    fetch: async () => response(201, "resultado_desconhecido"),
    logger,
    url: "http://127.0.0.1:3742",
    secret,
  });

  assert.deepEqual(result, { kind: "invalid_response", status: 201 });
  assert.equal(
    logger.entries.some(
      ({ message }) => message === "[DENUNCIAS-BRIDGE] resposta inválida",
    ),
    true,
  );
});

test("segredo nunca aparece nos logs, inclusive em falha", async () => {
  const logger = createLogger();

  await sendDenunciaToBridge(createInput(), {
    fetch: async () => {
      throw new TypeError(`falha contendo ${secret}`);
    },
    logger,
    url: "http://127.0.0.1:3742",
    secret,
  });

  assert.equal(JSON.stringify(logger.entries).includes(secret), false);
});

function accusedInput(overrides = {}) {
  return {
    reportId: "22a1e7b8-5dd8-4f98-834f-dbc94585771c",
    sourceGuildId: "123456789012345678",
    accusedUserId: "223456789012345678",
    accusedDisplayName: "João da Silva",
    addedByStaffId: "323456789012345678",
    addedAt: "2026-09-14T12:34:56.789Z",
    ...overrides,
  };
}

test("sincronizacao de denunciado usa rota, autenticacao e payload contratados", async () => {
  let requestUrl;
  let requestOptions;
  const input = accusedInput();

  const result = await syncDenunciaAccusedIdentity(input, {
    fetch: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return response(201, "");
    },
    logger: createLogger(),
    url: "http://127.0.0.1:3742/",
    secret,
  });

  assert.deepEqual(result, { kind: "synced", status: 201 });
  assert.equal(
    requestUrl,
    "http://127.0.0.1:3742/internal/denuncias/22a1e7b8-5dd8-4f98-834f-dbc94585771c/accused",
  );
  assert.equal(requestOptions.method, "POST");
  assert.equal(requestOptions.headers["X-Bridge-Secret"], secret);
  assert.equal(requestOptions.headers["Content-Type"], "application/json; charset=utf-8");
  assert.deepEqual(JSON.parse(requestOptions.body), input);
  assert.deepEqual(buildDenunciaAccusedIdentityPayload(input), input);
});

test("resposta 200 da sincronizacao de denunciado e sucesso idempotente", async () => {
  const result = await syncDenunciaAccusedIdentity(accusedInput(), {
    fetch: async () => response(200, ""),
    logger: createLogger(),
    url: "http://127.0.0.1:3742",
    secret,
  });

  assert.deepEqual(result, { kind: "already_synced", status: 200 });
});

for (const status of [400, 401, 404, 409, 500, 503]) {
  test(`sincronizacao de denunciado trata HTTP ${status} sem lancar`, async () => {
    const result = await syncDenunciaAccusedIdentity(accusedInput(), {
      fetch: async () => response(status, ""),
      logger: createLogger(),
      url: "http://127.0.0.1:3742",
      secret,
    });

    assert.deepEqual(result, { kind: "http_error", status });
  });
}

test("timeout da sincronizacao de denunciado e tratado", async () => {
  const result = await syncDenunciaAccusedIdentity(accusedInput(), {
    fetch: async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        reject(new DOMException("aborted", "AbortError"));
      });
    }),
    logger: createLogger(),
    timeoutMs: 10,
    url: "http://127.0.0.1:3742",
    secret,
  });

  assert.deepEqual(result, { kind: "timeout" });
});

test("sincronizacao de denunciado indisponivel nao expoe secret nos logs", async () => {
  const logger = createLogger();
  const result = await syncDenunciaAccusedIdentity(accusedInput(), {
    fetch: async () => {
      throw new TypeError(`falha contendo ${secret}`);
    },
    logger,
    url: "http://127.0.0.1:3742",
    secret,
  });

  assert.deepEqual(result, { kind: "unavailable" });
  assert.equal(JSON.stringify(logger.entries).includes(secret), false);
});
