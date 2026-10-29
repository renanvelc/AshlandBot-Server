import assert from "node:assert/strict";
import test from "node:test";
import { PermissionFlagsBits } from "discord.js";
import { sendTicketCommand } from "../dist/commands/sendTicket.js";

function harness(existingMessage) {
  const edits = [];
  const sends = [];
  const replies = [];
  const botUser = { id: "223456789012345678" };
  const message = existingMessage === undefined ? undefined : {
    author: existingMessage.author ?? botUser,
    async edit(payload) {
      if (existingMessage.editError) throw new Error("edit failed");
      edits.push(payload);
    },
  };
  const channel = {
    isTextBased: () => true,
    permissionsFor: () => ({ has: () => true }),
    messages: { async fetch() { return message; } },
    async send(payload) { sends.push(payload); },
    toString: () => "<#323456789012345678>",
  };
  const interaction = {
    guild: { channels: { async fetch() { return channel; } } },
    memberPermissions: { has: (permission) => permission === PermissionFlagsBits.Administrator },
    client: { user: botUser },
    async reply(payload) { replies.push(payload); },
  };
  return { interaction, edits, sends, replies };
}

async function withPanelEnvironment(messageId, action) {
  const previousChannel = process.env.TICKET_PANEL_CHANNEL_ID;
  const previousMessage = process.env.TICKET_PANEL_MESSAGE_ID;
  process.env.TICKET_PANEL_CHANNEL_ID = "323456789012345678";
  if (messageId === undefined) delete process.env.TICKET_PANEL_MESSAGE_ID;
  else process.env.TICKET_PANEL_MESSAGE_ID = messageId;
  try {
    await action();
  } finally {
    if (previousChannel === undefined) delete process.env.TICKET_PANEL_CHANNEL_ID;
    else process.env.TICKET_PANEL_CHANNEL_ID = previousChannel;
    if (previousMessage === undefined) delete process.env.TICKET_PANEL_MESSAGE_ID;
    else process.env.TICKET_PANEL_MESSAGE_ID = previousMessage;
  }
}

test("send-ticket edita o painel configurado sem criar mensagem duplicada", async () => {
  await withPanelEnvironment("423456789012345678", async () => {
    const h = harness({});
    await sendTicketCommand.execute(h.interaction);
    assert.equal(h.edits.length, 1);
    assert.equal(h.sends.length, 0);
    assert.match(h.replies[0].content, /atualizada sem criar outra mensagem/);
  });
});

test("ID de painel inválido falha fechado e não publica duplicata", async () => {
  await withPanelEnvironment("423456789012345678", async () => {
    const h = harness(undefined);
    await sendTicketCommand.execute(h.interaction);
    assert.equal(h.edits.length, 0);
    assert.equal(h.sends.length, 0);
    assert.match(h.replies[0].content, /não foi encontrada/);
  });
});

test("painel de outro autor falha fechado e não publica duplicata", async () => {
  await withPanelEnvironment("423456789012345678", async () => {
    const h = harness({ author: { id: "523456789012345678" } });
    await sendTicketCommand.execute(h.interaction);
    assert.equal(h.edits.length, 0);
    assert.equal(h.sends.length, 0);
    assert.match(h.replies[0].content, /não pertence a este bot/);
  });
});

test("falha de edição não usa publicação como fallback", async () => {
  await withPanelEnvironment("423456789012345678", async () => {
    const h = harness({ editError: true });
    await sendTicketCommand.execute(h.interaction);
    assert.equal(h.edits.length, 0);
    assert.equal(h.sends.length, 0);
    assert.match(h.replies[0].content, /Ocorreu um erro/);
  });
});

test("ausência de TICKET_PANEL_MESSAGE_ID preserva a publicação inicial", async () => {
  await withPanelEnvironment(undefined, async () => {
    const h = harness(undefined);
    await sendTicketCommand.execute(h.interaction);
    assert.equal(h.edits.length, 0);
    assert.equal(h.sends.length, 1);
    assert.match(h.replies[0].content, /Configure TICKET_PANEL_MESSAGE_ID/);
  });
});
