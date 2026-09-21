import assert from "node:assert/strict";
import test from "node:test";
import { ButtonStyle, ComponentType, MessageFlags } from "discord.js";
import { ASHLAND_COLORS } from "../dist/utils/componentsV2.js";
import {
  buildDenunciaEvidenceCollectionMessage,
  buildDenunciaEvidenceFinalizedMessage,
} from "../dist/utils/denunciaEvidenceView.js";

function inspect(payload) {
  assert.equal(payload.components.length, 1);
  const container = payload.components[0].toJSON();
  const text = container.components
    .filter(({ type }) => type === ComponentType.TextDisplay)
    .map(({ content }) => content)
    .join("\n");
  return {
    container,
    text,
    separators: container.components.filter(
      ({ type }) => type === ComponentType.Separator,
    ),
    actionRows: container.components.filter(
      ({ type }) => type === ComponentType.ActionRow,
    ),
  };
}

test("COLLECTING usa Container amarelo com copy e botão preservados", () => {
  const payload = buildDenunciaEvidenceCollectionMessage("report-1");
  assert.equal(payload.flags, MessageFlags.IsComponentsV2);
  assert.equal(Object.hasOwn(payload, "content"), false);
  assert.equal(Object.hasOwn(payload, "embeds"), false);
  assert.deepEqual(payload.allowedMentions, { parse: [] });

  const { container, text, separators, actionRows } = inspect(payload);
  assert.equal(container.type, ComponentType.Container);
  assert.equal(container.accent_color, ASHLAND_COLORS.warning);
  assert.match(text, /## Envio de provas/);
  assert.match(text, /Sua denúncia foi registrada com sucesso/);
  assert.match(text, /Prints e imagens podem ser enviados diretamente/);
  assert.match(text, /Medal, YouTube, Streamable ou Google Drive/);
  assert.match(text, /Você pode enviar quantas mensagens forem necessárias/);
  assert.match(text, /Finalizar envio de provas/);
  assert.match(text, /É necessário enviar pelo menos uma prova válida/);
  assert.equal(separators.length, 1);
  assert.equal(actionRows.length, 1);
  assert.equal(actionRows[0].components.length, 1);
  const [button] = actionRows[0].components;
  assert.equal(button.custom_id, "denuncia_evidence:finalize:report-1");
  assert.equal(button.label, "Finalizar envio de provas");
  assert.equal(button.emoji.name, "✅");
  assert.equal(button.style, ButtonStyle.Success);
});

test("FINALIZED usa Container verde, singular e nenhum botão", () => {
  const payload = buildDenunciaEvidenceFinalizedMessage(1);
  assert.equal(payload.flags, MessageFlags.IsComponentsV2);
  assert.equal(Object.hasOwn(payload, "content"), false);
  assert.equal(Object.hasOwn(payload, "embeds"), false);
  assert.deepEqual(payload.allowedMentions, { parse: [] });

  const { container, text, actionRows } = inspect(payload);
  assert.equal(container.accent_color, ASHLAND_COLORS.success);
  assert.match(text, /## ✅ Provas finalizadas/);
  assert.match(text, /Foram recebidas \*\*1 evidência\*\*/);
  assert.match(text, /material está pronto para ser encaminhado/);
  assert.equal(actionRows.length, 0);
});

test("FINALIZED usa plural para múltiplas evidências", () => {
  const { text, actionRows } = inspect(buildDenunciaEvidenceFinalizedMessage(3));
  assert.match(text, /Foram recebidas \*\*3 evidências\*\*/);
  assert.equal(actionRows.length, 0);
});
