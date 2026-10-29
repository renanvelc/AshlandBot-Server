import assert from "node:assert/strict";
import test from "node:test";
import { ButtonStyle, ComponentType, MessageFlags } from "discord.js";
import {
  buildServiceNotificationMessage,
  getServiceNotificationName,
} from "../dist/utils/serviceNotificationView.js";

function allNestedComponents(component) {
  const json = typeof component.toJSON === "function" ? component.toJSON() : component;
  return [json, ...(json.components ?? []).flatMap(allNestedComponents)];
}

test("DM usa somente Components V2 com Container, textos e botão Link correto", () => {
  const message = buildServiceNotificationMessage({
    guildId: "123456789012345678",
    channelId: "223456789012345678",
    serviceKind: "ticket",
    ticketType: "suporte",
    staffDisplayName: "Staff Ashland",
  });
  assert.equal(message.flags, MessageFlags.IsComponentsV2);
  assert.deepEqual(message.allowedMentions, { parse: [] });
  assert.equal(message.components.length, 1);

  const nested = allNestedComponents(message.components[0]);
  assert.equal(nested[0].type, ComponentType.Container);
  const text = nested
    .filter((component) => component.type === ComponentType.TextDisplay)
    .map((component) => component.content)
    .join("\n");
  assert.match(text, /Notificação de atendimento/);
  assert.match(text, /Atendimento:\*\* Suporte/);
  assert.match(text, /Solicitado por:\*\* Staff Ashland/);
  assert.doesNotMatch(text, /descrição|evidência/i);

  const button = nested.find((component) => component.type === ComponentType.Button);
  assert.equal(button.style, ButtonStyle.Link);
  assert.equal(button.label, "Ir para atendimento");
  assert.equal(
    button.url,
    "https://discord.com/channels/123456789012345678/223456789012345678",
  );
  assert.equal("custom_id" in button, false);
});

test("mapeia todos os atendimentos contemplados e exclui tipos desconhecidos", () => {
  assert.deepEqual(
    [
      "suporte",
      "denuncia",
      "bugs",
      "eventos",
      "creators",
      "lore",
      "financeiro",
      "doacoes",
      "ilegal",
      "fraternidade",
      "universidade",
      "parcerias",
    ].map((ticketType) => getServiceNotificationName("ticket", ticketType)),
    [
      "Suporte",
      "Denúncias",
      "Bugs",
      "Eventos",
      "Creators",
      "Lore",
      "Financeiro",
      "Doações",
      "Ilegal",
      "Fraternidade",
      "Universidade",
      "Parcerias",
    ],
  );
  assert.equal(getServiceNotificationName("proposal", null), "Propostas de Comércios");
  assert.equal(getServiceNotificationName("ticket", "unsupported"), undefined);
  assert.equal(getServiceNotificationName("ticket", null), undefined);
});

test("nome dinâmico não produz menções, markdown ou links inesperados", () => {
  const message = buildServiceNotificationMessage({
    guildId: "1",
    channelId: "2",
    serviceKind: "proposal",
    ticketType: null,
    staffDisplayName: "**Chefe** @everyone <@123> [site](https://evil.test)",
  });
  const text = allNestedComponents(message.components[0])
    .filter((component) => component.type === ComponentType.TextDisplay)
    .map((component) => component.content)
    .join("\n");

  assert.doesNotMatch(text, /@everyone|<@123>|https:\/\/evil\.test/);
  assert.match(text, /＠everyone/);
  assert.match(text, /https：／／evil．test/);
  assert.doesNotMatch(text, /\*\*Chefe\*\*/);
  assert.deepEqual(message.allowedMentions, { parse: [] });
});

test("tipo não suportado é rejeitado sem fallback baseado em texto dinâmico", () => {
  assert.throws(
    () => buildServiceNotificationMessage({
      guildId: "1",
      channelId: "2",
      serviceKind: "ticket",
      ticketType: "unsupported",
      staffDisplayName: "Staff",
    }),
    /não suportado/,
  );
});
