import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { MessageFlags } from "discord.js";
import { sendAllowlistCommand } from "../dist/commands/sendAllowlist.js";
import { setupAllowlistCommand } from "../dist/commands/setupAllowlist.js";

const CHANNEL_ID = "123456789012345678";

function member(authorized) {
  return {
    permissions: { has: () => authorized },
    roles: { cache: { has: () => false } },
  };
}

function createInteraction({ authorized = true, channel } = {}) {
  const replies = [];
  const fetches = [];
  return {
    replies,
    fetches,
    value: {
      member: member(authorized),
      memberPermissions: { has: () => authorized },
      client: { user: { id: "bot" } },
      guild: {
        channels: {
          async fetch(channelId) {
            fetches.push(channelId);
            return channel ?? null;
          },
        },
      },
      async reply(payload) {
        replies.push(payload);
      },
    },
  };
}

function textChannel({ canSend = true } = {}) {
  const messages = [];
  return {
    messages,
    isSendable: () => true,
    permissionsFor: () => ({ has: () => canSend }),
    async send(payload) {
      messages.push(payload);
    },
    toString: () => `<#${CHANNEL_ID}>`,
  };
}

async function withPanelChannelId(value, action) {
  const previous = process.env.ALLOWLIST_PANEL_CHANNEL_ID;
  if (value === undefined) delete process.env.ALLOWLIST_PANEL_CHANNEL_ID;
  else process.env.ALLOWLIST_PANEL_CHANNEL_ID = value;
  try {
    await action();
  } finally {
    if (previous === undefined) delete process.env.ALLOWLIST_PANEL_CHANNEL_ID;
    else process.env.ALLOWLIST_PANEL_CHANNEL_ID = previous;
  }
}

test("send-allowlist preserva nome e descrição do slash command", () => {
  const data = sendAllowlistCommand.data.toJSON();
  assert.equal(data.name, "send-allowlist");
  assert.equal(data.description, "Envia o painel de Allowlist no canal configurado.");
});

test("send-allowlist rejeita membro sem autorização somente de forma ephemeral", async () => {
  await withPanelChannelId(CHANNEL_ID, async () => {
    const interaction = createInteraction({ authorized: false });
    await sendAllowlistCommand.execute(interaction.value);

    assert.equal(interaction.fetches.length, 0);
    assert.equal(interaction.replies.length, 1);
    assert.equal(interaction.replies[0].ephemeral, true);
    assert.match(interaction.replies[0].content, /não possui permissão/);
  });
});

test("send-allowlist valida configuração, canal e permissão de envio", async () => {
  await withPanelChannelId(undefined, async () => {
    const interaction = createInteraction();
    await sendAllowlistCommand.execute(interaction.value);
    assert.equal(interaction.replies[0].ephemeral, true);
    assert.match(interaction.replies[0].content, /ALLOWLIST_PANEL_CHANNEL_ID/);
  });

  await withPanelChannelId(CHANNEL_ID, async () => {
    const missing = createInteraction();
    await sendAllowlistCommand.execute(missing.value);
    assert.equal(missing.replies[0].ephemeral, true);
    assert.match(missing.replies[0].content, /não existe/);

    const incompatible = createInteraction({ channel: { isSendable: () => false } });
    await sendAllowlistCommand.execute(incompatible.value);
    assert.equal(incompatible.replies[0].ephemeral, true);
    assert.match(incompatible.replies[0].content, /não é compatível/);

    const channel = textChannel({ canSend: false });
    const forbidden = createInteraction({ channel });
    await sendAllowlistCommand.execute(forbidden.value);
    assert.equal(channel.messages.length, 0);
    assert.equal(forbidden.replies[0].ephemeral, true);
    assert.match(forbidden.replies[0].content, /Não possuo permissão/);
  });
});

test("send-allowlist envia diretamente o painel V2 e confirma de forma ephemeral", async () => {
  await withPanelChannelId(CHANNEL_ID, async () => {
    const channel = textChannel();
    const interaction = createInteraction({ channel });
    await sendAllowlistCommand.execute(interaction.value);

    assert.deepEqual(interaction.fetches, [CHANNEL_ID]);
    assert.equal(channel.messages.length, 1);
    assert.equal(channel.messages[0].flags, MessageFlags.IsComponentsV2);
    assert.equal(channel.messages[0].components.length, 1);
    assert.equal(interaction.replies.length, 1);
    assert.equal(interaction.replies[0].ephemeral, true);
    assert.equal(
      interaction.replies[0].content,
      `✅ Painel de Allowlist enviado com sucesso em <#${CHANNEL_ID}>.`,
    );
  });
});

test("setupallowlist continua respondendo à própria interação com o painel V2", async () => {
  const replies = [];
  await setupAllowlistCommand.execute({
    guild: {},
    memberPermissions: { has: () => true },
    reply: async (payload) => replies.push(payload),
  });

  assert.equal(replies.length, 1);
  assert.equal(replies[0].flags, MessageFlags.IsComponentsV2);
  assert.equal(replies[0].components.length, 1);
  assert.equal("ephemeral" in replies[0], false);
});

test("send-allowlist está no registro REST e no roteamento de interações", () => {
  const indexSource = readFileSync(join(process.cwd(), "src", "index.ts"), "utf8");
  const commandSource = readFileSync(
    join(process.cwd(), "src", "commands", "sendAllowlist.ts"),
    "utf8",
  );
  const interactionSource = readFileSync(
    join(process.cwd(), "src", "events", "interactionCreate.ts"),
    "utf8",
  );

  assert.match(indexSource, /sendAllowlistCommand\.data\.toJSON\(\)/);
  assert.match(commandSource, /buildAllowlistPanelMessage\(\)/);
  assert.doesNotMatch(commandSource, /ContainerBuilder|TextDisplayBuilder|EmbedBuilder/);
  assert.match(
    interactionSource,
    /commands\.set\(sendAllowlistCommand\.data\.name, sendAllowlistCommand\)/,
  );
});
