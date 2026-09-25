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

export const PROPOSTA_OPEN_CUSTOM_ID = "proposta_open";

export interface PropostaPanelMessage {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
}

export function buildPropostaPanelMessage(): PropostaPanelMessage {
  const openButton = new ButtonBuilder()
    .setCustomId(PROPOSTA_OPEN_CUSTOM_ID)
    .setLabel("Fazer Proposta")
    .setEmoji("📋")
    .setStyle(ButtonStyle.Secondary);

  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.primary)
    .addTextDisplayComponents(buildV2Title("Central de Propostas"))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "Deseja apresentar uma proposta para assumir ou desenvolver algo dentro do servidor?\n\n" +
          "Utilize este sistema para enviar sua proposta à Staff. As propostas podem envolver estabelecimentos, negócios ou outras situações relacionadas ao RP.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "**Antes de enviar uma proposta**\n" +
          "• Apresente uma proposta clara e objetiva.\n" +
          "• Explique adequadamente o que deseja realizar dentro do RP.\n" +
          "• Evite enviar propostas sem informações suficientes para análise.\n" +
          "• Aguarde o atendimento da Staff após o envio.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "Clique no botão abaixo para iniciar sua proposta.",
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(openButton),
    );

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
  };
}
