import assert from "node:assert/strict";
import test from "node:test";
import {
  ButtonStyle,
  ComponentType,
  MessageFlags,
} from "discord.js";
import { buildRulesMessage } from "../dist/utils/rulesView.js";

test("painel de regras usa exclusivamente Components V2 e preserva o botao Link", () => {
  const rulesUrl = "https://example.com/regras";
  const payload = buildRulesMessage(rulesUrl);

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

  const button = actionRow.components[0];
  assert.equal(button.type, ComponentType.Button);
  assert.equal(button.style, ButtonStyle.Link);
  assert.equal(button.url, rulesUrl);
  assert.equal(button.label, "Ver regras");
  assert.equal(button.emoji.name, "↗️");
  assert.equal("custom_id" in button, false);
});
