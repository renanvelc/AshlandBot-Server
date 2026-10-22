import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { PermissionFlagsBits } from "discord.js";
import { pingCommand } from "../dist/commands/ping.js";
import { rankingCommand } from "../dist/commands/ranking.js";
import {
  handleRankingResetButton,
  rankingResetCommand,
} from "../dist/commands/rankingReset.js";
import { sendAllowlistCommand } from "../dist/commands/sendAllowlist.js";
import { sendPropostaCommand } from "../dist/commands/sendProposta.js";
import { sendTicketCommand } from "../dist/commands/sendTicket.js";
import { setupAllowlistCommand } from "../dist/commands/setupAllowlist.js";
import { setupPropostaCommand } from "../dist/commands/setupProposta.js";
import { setupRulesCommand } from "../dist/commands/setupRules.js";
import { setupTicketCommand } from "../dist/commands/setupTicket.js";
import { sugestoesCommand } from "../dist/commands/sugestoes.js";
import { ticketRankingStore } from "../dist/data/ticketRanking.js";

const administrativeCommands = [
  setupTicketCommand,
  setupAllowlistCommand,
  sendTicketCommand,
  sendAllowlistCommand,
  setupRulesCommand,
  sendPropostaCommand,
  setupPropostaCommand,
];

const ADMINISTRATOR_PERMISSION = PermissionFlagsBits.Administrator.toString();
const deniedMessage = "❌ Você não possui permissão para usar este comando administrativo.";

function createDeniedInteraction() {
  const replies = [];
  const effects = [];
  const value = {
    guild: {},
    memberPermissions: {
      has(permission) {
        assert.equal(permission, PermissionFlagsBits.Administrator);
        return false;
      },
    },
    async reply(payload) {
      replies.push(payload);
    },
  };

  for (const property of ["channel", "client", "options"]) {
    Object.defineProperty(value, property, {
      get() {
        effects.push(property);
        throw new Error(`Efeito administrativo acessado após negação: ${property}`);
      },
    });
  }

  Object.defineProperty(value.guild, "channels", {
    get() {
      effects.push("guild.channels");
      throw new Error("Operação de canal iniciada após negação");
    },
  });

  return { effects, replies, value };
}

async function withoutEnvironment(names, action) {
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  for (const name of names) delete process.env[name];

  try {
    await action();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("os sete comandos administrativos serializam Administrator no payload REST", () => {
  for (const command of administrativeCommands) {
    const data = command.data.toJSON();
    assert.equal(
      data.default_member_permissions,
      ADMINISTRATOR_PERMISSION,
      `/${data.name} não serializou Administrator`,
    );
  }
});

test("membro comum é bloqueado antes de qualquer operação administrativa", async () => {
  for (const command of administrativeCommands) {
    const interaction = createDeniedInteraction();

    await command.execute(interaction.value);

    assert.deepEqual(interaction.effects, [], `/${command.data.name} iniciou efeitos colaterais`);
    assert.deepEqual(interaction.replies, [{ content: deniedMessage, ephemeral: true }]);
  }
});

test("Administrator passa pela autorização dos sete comandos", async () => {
  await withoutEnvironment([
    "TICKET_PANEL_CHANNEL_ID",
    "ALLOWLIST_PANEL_CHANNEL_ID",
    "GITBOOK_RULES_URL",
    "RULES_CHANNEL_ID",
    "PROPOSTA_CHANNEL_ID",
  ], async () => {
    for (const command of administrativeCommands) {
      const replies = [];
      const interaction = {
        guild: {},
        channel: null,
        memberPermissions: {
          has(permission) {
            assert.equal(permission, PermissionFlagsBits.Administrator);
            return true;
          },
        },
        async reply(payload) {
          replies.push(payload);
        },
      };

      await command.execute(interaction);

      assert.equal(replies.length, 1, `/${command.data.name} não respondeu`);
      assert.notEqual(replies[0].content, deniedMessage, `/${command.data.name} negou Administrator`);
    }
  });
});

test("comandos públicos continuam sem restrição e executáveis por membro comum", async () => {
  assert.equal(pingCommand.data.toJSON().default_member_permissions, undefined);
  assert.equal(rankingCommand.data.toJSON().default_member_permissions, undefined);

  const pingReplies = [];
  await pingCommand.execute({
    async reply(payload) {
      pingReplies.push(payload);
    },
  });
  assert.deepEqual(pingReplies, ["🏓 Pong!"]);

  const rankingReplies = [];
  let deferred = false;
  await rankingCommand.execute({
    guild: {
      id: "public-ranking-guild",
      members: {
        cache: new Map(),
        async fetch() {
          return null;
        },
      },
    },
    async deferReply() {
      deferred = true;
    },
    async editReply(payload) {
      rankingReplies.push(payload);
    },
  });
  assert.equal(deferred, true);
  assert.equal(rankingReplies.length, 1);
});

test("ranking-reset serializa Administrator e não consulta mais a allowlist antiga", () => {
  assert.equal(
    rankingResetCommand.data.toJSON().default_member_permissions,
    ADMINISTRATOR_PERMISSION,
  );

  const source = readFileSync(
    join(process.cwd(), "src", "commands", "rankingReset.ts"),
    "utf8",
  );
  assert.doesNotMatch(source, /RANKING_RESET_ROLE_IDS/);
  assert.match(
    source,
    /setDefaultMemberPermissions\(PermissionFlagsBits\.Administrator\)/,
  );
});

test("cargo anteriormente autorizado não permite executar nem confirmar ranking-reset", async () => {
  const previous = process.env.RANKING_RESET_ROLE_IDS;
  process.env.RANKING_RESET_ROLE_IDS = "123456789012345678";

  try {
    const commandReplies = [];
    let optionsAccessed = false;
    await rankingResetCommand.execute({
      guild: {},
      member: {
        roles: { cache: { has: () => true } },
      },
      memberPermissions: { has: () => false },
      get options() {
        optionsAccessed = true;
        throw new Error("Opções acessadas sem Administrator");
      },
      async reply(payload) {
        commandReplies.push(payload);
      },
    });

    assert.equal(optionsAccessed, false);
    assert.equal(commandReplies.length, 1);
    assert.equal(commandReplies[0].ephemeral, true);
    assert.match(commandReplies[0].content, /não possui permissão/);

    const buttonReplies = [];
    let updateCalled = false;
    await handleRankingResetButton({
      customId: "ranking_reset_confirm_111111111111111111_all",
      guild: {},
      user: { id: "111111111111111111" },
      member: {
        roles: { cache: { has: () => true } },
      },
      memberPermissions: { has: () => false },
      async reply(payload) {
        buttonReplies.push(payload);
      },
      async update() {
        updateCalled = true;
      },
    });

    assert.equal(updateCalled, false);
    assert.equal(buttonReplies.length, 1);
    assert.equal(buttonReplies[0].ephemeral, true);
    assert.match(buttonReplies[0].content, /não possui permissão/);
  } finally {
    if (previous === undefined) delete process.env.RANKING_RESET_ROLE_IDS;
    else process.env.RANKING_RESET_ROLE_IDS = previous;
  }
});

test("Administrator pode executar ranking-reset e recebe a confirmação", async () => {
  const originalCountClosures = ticketRankingStore.countClosures;
  ticketRankingStore.countClosures = () => 3;

  try {
    const replies = [];
    await rankingResetCommand.execute({
      guild: {},
      user: { id: "111111111111111111" },
      memberPermissions: {
        has(permission) {
          assert.equal(permission, PermissionFlagsBits.Administrator);
          return true;
        },
      },
      options: { getUser: () => null },
      async reply(payload) {
        replies.push(payload);
      },
    });

    assert.equal(replies.length, 1);
    assert.match(replies[0].content, /Todos os registros de ranking serão removidos/);
    assert.equal(replies[0].ephemeral, true);
    const buttons = replies[0].components[0].components;
    assert.equal(buttons[0].data.custom_id, "ranking_reset_confirm_111111111111111111_all");
  } finally {
    ticketRankingStore.countClosures = originalCountClosures;
  }
});

test("Administrator confirma reset geral e individual; não-Administrator não altera dados", async () => {
  const originalResetRanking = ticketRankingStore.resetRanking;
  const resetScopes = [];
  ticketRankingStore.resetRanking = (staffUserId) => {
    resetScopes.push(staffUserId);
    return 2;
  };

  try {
    for (const targetId of ["all", "222222222222222222"]) {
      const updates = [];
      const edits = [];
      await handleRankingResetButton({
        customId: `ranking_reset_confirm_111111111111111111_${targetId}`,
        guild: {},
        user: { id: "111111111111111111" },
        memberPermissions: {
          has(permission) {
            assert.equal(permission, PermissionFlagsBits.Administrator);
            return true;
          },
        },
        async reply() {
          assert.fail("Administrator recebeu negação inesperada");
        },
        async update(payload) {
          updates.push(payload);
        },
        async editReply(payload) {
          edits.push(payload);
        },
      });

      assert.equal(updates.length, 1);
      assert.match(updates[0].content, /Resetando o ranking/);
      assert.equal(edits.length, 1);
      assert.match(edits[0].content, /Reset .* concluído/);
    }

    assert.deepEqual(resetScopes, [undefined, "222222222222222222"]);
  } finally {
    ticketRankingStore.resetRanking = originalResetRanking;
  }
});

test("sugestoes reset mantém proteção do comando pai e bloqueia antes do subcomando", async () => {
  const data = sugestoesCommand.data.toJSON();
  assert.equal(data.default_member_permissions, ADMINISTRATOR_PERMISSION);
  assert.deepEqual(data.options?.map(({ name }) => name), ["reset"]);

  const replies = [];
  let optionsAccessed = false;
  const interaction = {
    guildId: "suggestion-guild",
    inGuild: () => true,
    memberPermissions: { has: () => false },
    get options() {
      optionsAccessed = true;
      throw new Error("Subcomando processado sem autorização");
    },
    async reply(payload) {
      replies.push(payload);
    },
  };

  await sugestoesCommand.execute(interaction);

  assert.equal(optionsAccessed, false);
  assert.equal(replies.length, 1);
});

test("o registro REST continua incluindo os sete payloads administrativos", () => {
  const source = readFileSync(join(process.cwd(), "src", "index.ts"), "utf8");

  for (const command of administrativeCommands) {
    const exportName = {
      "setup-ticket": "setupTicketCommand",
      setupallowlist: "setupAllowlistCommand",
      "send-ticket": "sendTicketCommand",
      "send-allowlist": "sendAllowlistCommand",
      setuprules: "setupRulesCommand",
      "send-proposta": "sendPropostaCommand",
      "setup-proposta": "setupPropostaCommand",
    }[command.data.name];

    assert.match(source, new RegExp(`${exportName}\\.data\\.toJSON\\(\\)`));
  }
});
