import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ButtonStyle, ComponentType, MessageFlags } from "discord.js";
import { sendPropostaCommand } from "../dist/commands/sendProposta.js";
import { setupPropostaCommand } from "../dist/commands/setupProposta.js";
import {
  createPropostaModal,
  handlePropostaButton,
} from "../dist/handlers/propostaHandler.js";
import {
  buildPropostaPanelMessage,
  PROPOSTA_OPEN_CUSTOM_ID,
} from "../dist/utils/propostaPanelView.js";

const CHANNEL_ID = "123456789012345678";

function inspectPanel() {
  const payload = buildPropostaPanelMessage();
  assert.equal(payload.flags, MessageFlags.IsComponentsV2);
  assert.equal("content" in payload, false);
  assert.equal("embeds" in payload, false);
  assert.equal(payload.components.length, 1);

  const container = payload.components[0].toJSON();
  assert.equal(container.type, ComponentType.Container);
  assert.equal(container.accent_color, 0x8b0000);

  const actionRows = container.components.filter(
    ({ type }) => type === ComponentType.ActionRow,
  );
  assert.equal(actionRows.length, 1);
  assert.equal(actionRows[0].components.length, 1);

  const button = actionRows[0].components[0];
  const text = container.components
    .filter(({ type }) => type === ComponentType.TextDisplay)
    .map(({ content }) => content)
    .join("\n");

  return { container, button, text };
}

function createInteraction({ authorized = true, fetchedChannel, currentChannel } = {}) {
  const replies = [];
  const fetches = [];

  return {
    replies,
    fetches,
    value: {
      member: {
        permissions: { has: () => authorized },
        roles: { cache: { has: () => false } },
      },
      memberPermissions: { has: () => authorized },
      client: { user: { id: "bot" } },
      channel: currentChannel ?? null,
      guild: {
        channels: {
          async fetch(channelId) {
            fetches.push(channelId);
            return fetchedChannel ?? null;
          },
        },
      },
      async reply(payload) {
        replies.push(payload);
      },
    },
  };
}

function textChannel({ canSend = true, sendable = true, id = CHANNEL_ID } = {}) {
  const messages = [];
  return {
    id,
    messages,
    isDMBased: () => false,
    isSendable: () => sendable,
    permissionsFor: () => ({ has: () => canSend }),
    async send(payload) {
      messages.push(payload);
    },
    toString: () => `<#${id}>`,
  };
}

async function withProposalChannel(value, action) {
  const previous = process.env.PROPOSTA_CHANNEL_ID;
  if (value === undefined) delete process.env.PROPOSTA_CHANNEL_ID;
  else process.env.PROPOSTA_CHANNEL_ID = value;
  try {
    await action();
  } finally {
    if (previous === undefined) delete process.env.PROPOSTA_CHANNEL_ID;
    else process.env.PROPOSTA_CHANNEL_ID = previous;
  }
}

test("Central de Propostas usa exclusivamente Components V2", () => {
  const { container, text } = inspectPanel();

  assert.match(text, /## Central de Propostas/);
  assert.match(text, /Deseja apresentar uma proposta/);
  assert.match(text, /Utilize este sistema para enviar sua proposta à Staff/);
  assert.doesNotMatch(
    text,
    /Preencha as informações solicitadas e aguarde a análise da equipe responsável/,
  );
  assert.match(text, /\*\*Antes de enviar uma proposta\*\*/);
  assert.match(text, /Apresente uma proposta clara e objetiva/);
  assert.match(text, /Explique adequadamente o que deseja realizar dentro do RP/);
  assert.match(text, /Evite enviar propostas sem informações suficientes/);
  assert.match(text, /Aguarde o atendimento da Staff após o envio/);
  assert.match(text, /Clique no botão abaixo para iniciar sua proposta/);
  assert.doesNotMatch(text, /Ashland Roleplay • Central de Propostas/);
  assert.ok(container.components.some(({ type }) => type === ComponentType.Separator));
  assert.equal(container.components.at(-1)?.type, ComponentType.ActionRow);
});

test("botão Fazer Proposta permanece dentro do Container e inalterado", () => {
  const { button } = inspectPanel();

  assert.equal(PROPOSTA_OPEN_CUSTOM_ID, "proposta_open");
  assert.equal(button.type, ComponentType.Button);
  assert.equal(button.custom_id, "proposta_open");
  assert.equal(button.label, "Fazer Proposta");
  assert.equal(button.emoji.name, "📋");
  assert.equal(button.style, ButtonStyle.Secondary);
});

test("/send-proposta publica no PROPOSTA_CHANNEL_ID e confirma somente em ephemeral", async () => {
  await withProposalChannel(CHANNEL_ID, async () => {
    const configuredChannel = textChannel();
    const invocationChannel = textChannel({ id: "987654321098765432" });
    const interaction = createInteraction({
      fetchedChannel: configuredChannel,
      currentChannel: invocationChannel,
    });

    await sendPropostaCommand.execute(interaction.value);

    assert.deepEqual(interaction.fetches, [CHANNEL_ID]);
    assert.equal(configuredChannel.messages.length, 1);
    assert.equal(invocationChannel.messages.length, 0);
    assert.equal(configuredChannel.messages[0].flags, MessageFlags.IsComponentsV2);
    assert.equal(interaction.replies.length, 1);
    assert.equal(interaction.replies[0].ephemeral, true);
    assert.match(interaction.replies[0].content, /Central de Propostas enviada com sucesso/);
  });
});

test("/setup-proposta publica no canal atual sem consultar PROPOSTA_CHANNEL_ID", async () => {
  await withProposalChannel("999999999999999999", async () => {
    const currentChannel = textChannel({ id: "987654321098765432" });
    const interaction = createInteraction({ currentChannel });

    await setupPropostaCommand.execute(interaction.value);

    assert.equal(interaction.fetches.length, 0);
    assert.equal(currentChannel.messages.length, 1);
    assert.equal(currentChannel.messages[0].flags, MessageFlags.IsComponentsV2);
    assert.equal(interaction.replies.length, 1);
    assert.equal(interaction.replies[0].ephemeral, true);
    assert.match(interaction.replies[0].content, /Prévia da Central de Propostas/);
  });
});

test("ambos os comandos preservam a autorização administrativa", async () => {
  await withProposalChannel(CHANNEL_ID, async () => {
    for (const command of [sendPropostaCommand, setupPropostaCommand]) {
      const channel = textChannel();
      const interaction = createInteraction({
        authorized: false,
        fetchedChannel: channel,
        currentChannel: channel,
      });

      await command.execute(interaction.value);

      assert.equal(interaction.fetches.length, 0);
      assert.equal(channel.messages.length, 0);
      assert.equal(interaction.replies.length, 1);
      assert.equal(interaction.replies[0].ephemeral, true);
      assert.match(interaction.replies[0].content, /não possui permissão/);
    }
  });
});

test("/send-proposta preserva validações de configuração, canal e permissão", async () => {
  await withProposalChannel(undefined, async () => {
    const interaction = createInteraction();
    await sendPropostaCommand.execute(interaction.value);
    assert.equal(interaction.replies[0].ephemeral, true);
    assert.match(interaction.replies[0].content, /PROPOSTA_CHANNEL_ID/);
  });

  await withProposalChannel(CHANNEL_ID, async () => {
    const missing = createInteraction();
    await sendPropostaCommand.execute(missing.value);
    assert.equal(missing.replies[0].ephemeral, true);
    assert.match(missing.replies[0].content, /não existe/);

    const incompatible = createInteraction({
      fetchedChannel: textChannel({ sendable: false }),
    });
    await sendPropostaCommand.execute(incompatible.value);
    assert.equal(incompatible.replies[0].ephemeral, true);
    assert.match(incompatible.replies[0].content, /não é compatível/);

    const forbiddenChannel = textChannel({ canSend: false });
    const forbidden = createInteraction({ fetchedChannel: forbiddenChannel });
    await sendPropostaCommand.execute(forbidden.value);
    assert.equal(forbiddenChannel.messages.length, 0);
    assert.equal(forbidden.replies[0].ephemeral, true);
    assert.match(forbidden.replies[0].content, /Não possuo permissão/);
  });
});

test("os dois comandos usam o mesmo builder e substituem /proposta nos registros", () => {
  const sendSource = readFileSync(
    join(process.cwd(), "src", "commands", "sendProposta.ts"),
    "utf8",
  );
  const setupSource = readFileSync(
    join(process.cwd(), "src", "commands", "setupProposta.ts"),
    "utf8",
  );
  const indexSource = readFileSync(join(process.cwd(), "src", "index.ts"), "utf8");
  const interactionSource = readFileSync(
    join(process.cwd(), "src", "events", "interactionCreate.ts"),
    "utf8",
  );

  assert.equal(sendPropostaCommand.data.toJSON().name, "send-proposta");
  assert.equal(setupPropostaCommand.data.toJSON().name, "setup-proposta");
  assert.match(sendSource, /buildPropostaPanelMessage\(\)/);
  assert.match(setupSource, /buildPropostaPanelMessage\(\)/);
  assert.doesNotMatch(sendSource + setupSource, /EmbedBuilder|ContainerBuilder|TextDisplayBuilder/);

  assert.match(indexSource, /sendPropostaCommand\.data\.toJSON\(\)/);
  assert.match(indexSource, /setupPropostaCommand\.data\.toJSON\(\)/);
  assert.doesNotMatch(indexSource, /propostaCommand\.data\.toJSON\(\)/);
  assert.match(
    interactionSource,
    /commands\.set\(sendPropostaCommand\.data\.name, sendPropostaCommand\)/,
  );
  assert.match(
    interactionSource,
    /commands\.set\(setupPropostaCommand\.data\.name, setupPropostaCommand\)/,
  );
  assert.doesNotMatch(
    interactionSource,
    /commands\.set\(propostaCommand\.data\.name, propostaCommand\)/,
  );
});

test("proposta_open continua roteado e abre o modal com os campos originais", async () => {
  const interactionSource = readFileSync(
    join(process.cwd(), "src", "events", "interactionCreate.ts"),
    "utf8",
  );
  assert.match(
    interactionSource,
    /interaction\.customId === "proposta_open" \|\| interaction\.customId === "proposta_close"/,
  );

  const shown = [];
  await handlePropostaButton({
    customId: "proposta_open",
    async showModal(modal) {
      shown.push(modal.toJSON());
    },
  });

  assert.equal(shown.length, 1);
  assert.deepEqual(shown[0], createPropostaModal().toJSON());
  assert.equal(shown[0].custom_id, "proposta_modal");
  assert.deepEqual(
    shown[0].components.map(({ components }) => components[0].custom_id),
    ["proposta_responsavel", "proposta_descricao"],
  );
});
