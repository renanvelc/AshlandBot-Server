import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  TextDisplayBuilder,
} from "discord.js";
import type { MessageCreateOptions } from "discord.js";
import {
  ASHLAND_COLORS,
  buildV2Notice,
  buildV2Separator,
  buildV2Title,
} from "./componentsV2.js";

export function buildRulesView(rulesUrl: string): ContainerBuilder[] {
  const rulesButton = new ButtonBuilder()
    .setLabel("Ver regras")
    .setEmoji("↗️")
    .setStyle(ButtonStyle.Link)
    .setURL(rulesUrl);

  const buttonRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    rulesButton,
  );

  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.primary)
    .addTextDisplayComponents(buildV2Title("📜 Regras"))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "**Leia antes de jogar**\n" +
          "Para garantir uma experiência organizada e agradável para todos, é importante conhecer e seguir as regras e diretrizes do servidor.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      buildV2Notice(
        "As regras podem ser atualizadas a qualquer momento. É responsabilidade de todos acompanhar eventuais alterações.",
        "warning",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "Consulte abaixo todas as regras do servidor.",
      ),
    )
    .addActionRowComponents(buttonRow);

  return [container];
}

export function buildRulesMessage(rulesUrl: string): MessageCreateOptions {
  return {
    components: buildRulesView(rulesUrl),
    flags: MessageFlags.IsComponentsV2,
  };
}
