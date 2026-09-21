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

const TEXT_DISPLAY_LIMIT = 4_000;

export const ALLOWLIST_SERVICE_BUTTON_IDS = {
  questionnaire: "allowlist_questionnaire_start",
  close: "allowlist_ticket_close",
} as const;

export interface AllowlistServiceViewData {
  candidateUserId: string;
  characterName: string;
  characterAge: string;
  characterHistory: string;
}

export interface AllowlistServiceMessage {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: { users: string[] };
}

function splitField(label: string, value: string): string[] {
  const normalizedValue = value || "[Não informado]";
  const firstPrefix = `**${label}**\n`;

  if (firstPrefix.length + normalizedValue.length <= TEXT_DISPLAY_LIMIT) {
    return [`${firstPrefix}${normalizedValue}`];
  }

  const sections: string[] = [];
  let remaining = normalizedValue;
  let index = 0;

  while (remaining.length > 0) {
    const prefix = index === 0
      ? firstPrefix
      : `**${label} (continuação ${index + 1})**\n`;
    const available = TEXT_DISPLAY_LIMIT - prefix.length;
    sections.push(`${prefix}${remaining.slice(0, available)}`);
    remaining = remaining.slice(available);
    index += 1;
  }

  return sections;
}

export function buildAllowlistServiceMessage(
  data: AllowlistServiceViewData,
): AllowlistServiceMessage {
  const questionnaireButton = new ButtonBuilder()
    .setCustomId(ALLOWLIST_SERVICE_BUTTON_IDS.questionnaire)
    .setLabel("Iniciar Questionário")
    .setEmoji("📝")
    .setStyle(ButtonStyle.Success);
  const closeButton = new ButtonBuilder()
    .setCustomId(ALLOWLIST_SERVICE_BUTTON_IDS.close)
    .setLabel("Fechar Ticket")
    .setEmoji("🔒")
    .setStyle(ButtonStyle.Danger);
  const actions = new ActionRowBuilder<ButtonBuilder>().addComponents(
    questionnaireButton,
    closeButton,
  );

  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.primary)
    .addTextDisplayComponents(buildV2Title("Solicitação de Allowlist"))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `Sua solicitação foi registrada com sucesso, <@${data.candidateUserId}>.\n\n` +
          "Confira abaixo os dados enviados.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `**Nome do personagem**\n${data.characterName}\n\n` +
          `**Idade do personagem**\n${data.characterAge}`,
      ),
    );

  splitField("História do personagem", data.characterHistory).forEach((content) => {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(content),
    );
  });

  container
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "**PRÓXIMA ETAPA — QUESTIONÁRIO**\n\n" +
          "Antes de iniciar o questionário, certifique-se de estar preparado para responder às perguntas dentro do tempo determinado.\n\n" +
          "⏱️ Cada pergunta possui um limite de tempo próprio.\n\n" +
          "❗ Caso o tempo se esgote, a pergunta será encerrada e o questionário seguirá para a próxima.\n\n" +
          "Clique em **Iniciar Questionário** quando estiver pronto.\n\n" +
          "🔒 O ticket poderá ser fechado pela equipe após a conclusão da análise.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addActionRowComponents(actions);

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { users: [data.candidateUserId] },
  };
}
