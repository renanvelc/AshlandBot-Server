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
    .addTextDisplayComponents(buildV2Title("Bem-vindo(a) a Ashland!"))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "Sua história na cidade começa por aqui.\n\n" +
          "Para fazer parte de Ashland, você deverá concluir nossa Allowlist. " +
          "Clique no botão abaixo para iniciar e siga as etapas apresentadas.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "**Antes de começar:**\n" +
          "• Reserve alguns minutos para concluir o processo.\n" +
          "• Responda às perguntas com atenção.\n" +
          "• Evite sair enquanto estiver realizando a Allowlist.\n" +
          "• Leia cada instrução antes de continuar.\n\n" +
          "**Boa sorte. Nos vemos na cidade!**",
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
