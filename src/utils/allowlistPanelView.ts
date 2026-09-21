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

export const ALLOWLIST_OPEN_CUSTOM_ID = "allowlist_open";

export interface AllowlistPanelMessage {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
}

export function buildAllowlistPanelMessage(): AllowlistPanelMessage {
  const openButton = new ButtonBuilder()
    .setCustomId(ALLOWLIST_OPEN_CUSTOM_ID)
    .setLabel("Iniciar Allowlist")
    .setEmoji("📋")
    .setStyle(ButtonStyle.Primary);

  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.primary)
    .addTextDisplayComponents(buildV2Title("Sistema de Allowlist"))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "Bem-vindo ao sistema de Allowlist do servidor.\n\n" +
          "Para iniciar sua solicitação, clique no botão abaixo e siga todas as etapas solicitadas.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "**Antes de começar:**\n" +
          "• Tenha atenção ao preencher seus dados.\n" +
          "• Responda todas as perguntas corretamente.\n" +
          "• Evite sair durante o processo.\n" +
          "• Leia atentamente cada instrução.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(openButton),
    );

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
  };
}
