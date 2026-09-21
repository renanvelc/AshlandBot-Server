import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  TextDisplayBuilder,
} from "discord.js";
import {
  ASHLAND_COLORS,
  buildV2Separator,
  buildV2Title,
} from "./componentsV2.js";

const FINALIZE_PREFIX = "denuncia_evidence:finalize:";

export interface DenunciaEvidenceMessagePayload {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: { parse: [] };
}

export function buildDenunciaEvidenceCollectionMessage(
  reportId: string,
): DenunciaEvidenceMessagePayload {
  const button = new ButtonBuilder()
    .setCustomId(`${FINALIZE_PREFIX}${reportId}`)
    .setLabel("Finalizar envio de provas")
    .setEmoji("✅")
    .setStyle(ButtonStyle.Success);

  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.warning)
    .addTextDisplayComponents(buildV2Title("Envio de provas"))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "Sua denúncia foi registrada com sucesso.\n\n" +
        "Agora envie neste canal todas as provas relacionadas ao ocorrido.\n\n" +
        "• Prints e imagens podem ser enviados diretamente neste ticket.\n" +
        "• Vídeos ou gravações devem ser enviados por link, usando serviços como Medal, YouTube, Streamable ou Google Drive.\n" +
        "• Você pode enviar quantas mensagens forem necessárias.\n\n" +
        "Quando terminar, clique em **“Finalizar envio de provas”**.\n\n" +
        "⚠️ É necessário enviar pelo menos uma prova válida para que a denúncia possa ser analisada.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(button),
    );

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}

export function buildDenunciaEvidenceFinalizedMessage(
  evidenceCount: number,
): DenunciaEvidenceMessagePayload {
  const evidenceLabel = evidenceCount === 1 ? "evidência" : "evidências";
  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.success)
    .addTextDisplayComponents(buildV2Title("✅ Provas finalizadas"))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `Foram recebidas **${evidenceCount} ${evidenceLabel}** para esta denúncia.\n\n` +
        "O material está pronto para ser encaminhado à equipe responsável.",
      ),
    );

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}
