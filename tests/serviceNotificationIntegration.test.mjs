import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ButtonStyle } from "discord.js";
import { buildServiceActionRow } from "../dist/utils/serviceLegacyView.js";
import { buildTicketPanelMessage } from "../dist/utils/ticketPanelView.js";
import { buildPropostaPanelMessage } from "../dist/utils/propostaPanelView.js";

function customIds(components) {
  const collect = (component) => {
    const data = typeof component?.toJSON === "function" ? component.toJSON() : component;
    return [
      ...(typeof data?.custom_id === "string" ? [data.custom_id] : []),
      ...(data?.components ?? []).flatMap(collect),
    ];
  };
  return components.flatMap(collect);
}

test("fallback V1 mantém cinco botões na mesma Action Row para ticket e proposta", () => {
  for (const [serviceKind, expectedIds, closeLabel] of [
    ["ticket", ["ticket_claim", "ticket_transfer", "ticket_notify", "ticket_add_player", "ticket_close"], "Fechar Ticket"],
    ["proposal", ["proposta_claim", "proposta_transfer", "proposta_notify", "proposta_add_player", "proposta_close"], "Fechar Proposta"],
  ]) {
    const row = buildServiceActionRow(serviceKind, false).toJSON();
    assert.deepEqual(row.components.map(({ custom_id }) => custom_id), expectedIds);
    assert.deepEqual(
      row.components.map(({ style }) => style),
      Array(5).fill(ButtonStyle.Secondary),
    );
    assert.deepEqual(
      row.components.map(({ emoji }) => emoji.name),
      ["✋", "➡️", "🔔", "➕", "🔒"],
    );
    assert.equal(row.components[2].label, "Notificar");
    assert.equal(row.components[3].label, "Adicionar");
    assert.equal(row.components[4].label, closeLabel);
  }
});

test("interactionCreate roteia somente os dois customIds exatos ao handler correto", () => {
  const source = readFileSync(
    join(process.cwd(), "src", "events", "interactionCreate.ts"),
    "utf8",
  );
  assert.match(
    source,
    /interaction\.customId === "ticket_notify"[\s\S]*?handleServiceNotificationButton\(interaction, "ticket"\)/,
  );
  assert.match(
    source,
    /interaction\.customId === "proposta_notify"[\s\S]*?handleServiceNotificationButton\(interaction, "proposal"\)/,
  );
  assert.doesNotMatch(source, /customId\.startsWith\(["'](?:ticket|proposta)_notify/);
});

test("painéis públicos de tickets e propostas não recebem ações de notificação", () => {
  assert.equal(customIds(buildTicketPanelMessage().components).includes("ticket_notify"), false);
  assert.equal(customIds(buildPropostaPanelMessage().components).includes("proposta_notify"), false);
});
