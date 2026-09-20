import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ComponentType, MessageFlags } from "discord.js";
import { buildTicketPanelMessage } from "../dist/utils/ticketPanelView.js";

const EXPECTED_OPTIONS = [
  {
    value: "suporte",
    label: "Suporte",
    description: "Precisa de ajuda com algum problema?",
    emoji: "🛠️",
  },
  {
    value: "denuncia",
    label: "Denúncia",
    description: "Realizar uma denúncia",
    emoji: "🚨",
  },
  {
    value: "bugs",
    label: "Bugs",
    description: "Reportar um bug ou problema técnico",
    emoji: "⚙️",
  },
  {
    value: "eventos",
    label: "Eventos",
    description: "Dúvidas, sugestões ou informações sobre eventos",
    emoji: "🎉",
  },
  {
    value: "creators",
    label: "Creators",
    description: "Atendimento relacionado a criadores de conteúdo",
    emoji: "🎥",
  },
  {
    value: "lore",
    label: "Lore",
    description: "Dúvidas ou assuntos relacionados à lore do servidor",
    emoji: "📖",
  },
  {
    value: "financeiro",
    label: "Financeiro",
    description: "Assuntos financeiros do servidor",
    emoji: "💰",
  },
  {
    value: "doacoes",
    label: "Doações",
    description: "Dúvidas ou assuntos relacionados a doações",
    emoji: "💎",
  },
];

function getTicketMenu(payload) {
  assert.equal(payload.flags, MessageFlags.IsComponentsV2);
  assert.equal("content" in payload, false);
  assert.equal("embeds" in payload, false);
  assert.equal(payload.components.length, 1);

  const container = payload.components[0].toJSON();
  assert.equal(container.type, ComponentType.Container);

  const actionRow = container.components.find(
    (component) => component.type === ComponentType.ActionRow,
  );
  assert.ok(actionRow);
  assert.equal(actionRow.components.length, 1);

  const menu = actionRow.components[0];
  assert.equal(menu.type, ComponentType.StringSelect);
  return menu;
}

test("painel de tickets usa Components V2 com o select dentro do Container", () => {
  const menu = getTicketMenu(buildTicketPanelMessage());

  assert.equal(menu.custom_id, "ticket_type");
  assert.equal(menu.placeholder, "Selecione o tipo de atendimento");
});

test("select preserva valores, ordem, labels, descricoes e emojis", () => {
  const menu = getTicketMenu(buildTicketPanelMessage());
  const options = menu.options.map((option) => ({
    value: option.value,
    label: option.label,
    description: option.description,
    emoji: option.emoji.name,
  }));

  assert.deepEqual(options, EXPECTED_OPTIONS);
  assert.equal(new Set(options.map(({ value }) => value)).size, options.length);
});

test("setup-ticket e send-ticket usam o mesmo builder do painel", () => {
  for (const commandFile of ["setupTicket.ts", "sendTicket.ts"]) {
    const source = readFileSync(
      join(process.cwd(), "src", "commands", commandFile),
      "utf8",
    );

    assert.match(
      source,
      /import \{ buildTicketPanelMessage \} from "\.\.\/utils\/ticketPanelView\.js";/,
    );
    assert.match(source, /buildTicketPanelMessage\(\)/);
    assert.equal(source.includes("EmbedBuilder"), false);
  }
});
