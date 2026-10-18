import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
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
const STATE_COMPONENT_ID = 100;

export const PROPOSTA_SERVICE_BUTTON_IDS = {
  claim: "proposta_claim",
  route: "proposta_transfer",
  notify: "proposta_notify",
  addPlayer: "proposta_add_player",
  close: "proposta_close",
} as const;

export interface PropostaServiceState {
  assignedStaffId: string | null;
  assignedRoleId: string | null;
}

export interface PropostaServiceViewData extends PropostaServiceState {
  requesterId: string;
  responsibleName: string;
  description: string;
}

interface LegacyEmbedLike {
  title?: string | null;
  description?: string | null;
  fields?: readonly { name: string; value: string }[];
}

export interface PropostaServiceMessageSource {
  content?: string | null;
  components: readonly unknown[];
  embeds: readonly LegacyEmbedLike[];
}

export interface PropostaServiceMessagePayload {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: { parse: [] } | { users: string[] };
}

interface PropostaStaticContent {
  headerText: string[];
  fieldText: string[];
}

function splitSections(sections: string[]): string[] {
  const chunks: string[] = [];
  let current = "";

  for (const section of sections) {
    if (section.length > TEXT_DISPLAY_LIMIT) {
      if (current) {
        chunks.push(current);
        current = "";
      }

      for (let offset = 0; offset < section.length; offset += TEXT_DISPLAY_LIMIT) {
        chunks.push(section.slice(offset, offset + TEXT_DISPLAY_LIMIT));
      }
      continue;
    }

    const candidate = current ? `${current}\n\n${section}` : section;
    if (candidate.length > TEXT_DISPLAY_LIMIT) {
      chunks.push(current);
      current = section;
    } else {
      current = candidate;
    }
  }

  if (current) {
    chunks.push(current);
  }

  return chunks;
}

function initialStaticContent(data: PropostaServiceViewData): PropostaStaticContent {
  return {
    headerText: [
      buildV2Title("Nova Proposta").toJSON().content,
      `Olá, <@${data.requesterId}>!`,
    ],
    fieldText: splitSections([
      `**Nome do responsável**\n${data.responsibleName}`,
      `**Descrição da proposta**\n${data.description}`,
      "**Status**\nEm análise",
    ]),
  };
}

function buildStateText(state: PropostaServiceState): string {
  const responsible = state.assignedStaffId
    ? `<@${state.assignedStaffId}>`
    : "Aguardando atendimento";
  const area = state.assignedRoleId ? `<@&${state.assignedRoleId}>` : "Geral";

  return `**Atendente**\n${responsible}\n\n**Área**\n${area}`;
}

function buildActionRow(assigned: boolean): ActionRowBuilder<ButtonBuilder> {
  const claimButton = new ButtonBuilder()
    .setCustomId(PROPOSTA_SERVICE_BUTTON_IDS.claim)
    .setLabel(assigned ? "✓ Assumido" : "Assumir")
    .setEmoji("✋")
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(assigned);
  const routeButton = new ButtonBuilder()
    .setCustomId(PROPOSTA_SERVICE_BUTTON_IDS.route)
    .setLabel("Encaminhar")
    .setEmoji("➡️")
    .setStyle(ButtonStyle.Secondary);
  const notifyButton = new ButtonBuilder()
    .setCustomId(PROPOSTA_SERVICE_BUTTON_IDS.notify)
    .setLabel("Notificar")
    .setEmoji("🔔")
    .setStyle(ButtonStyle.Secondary);
  const addPlayerButton = new ButtonBuilder()
    .setCustomId(PROPOSTA_SERVICE_BUTTON_IDS.addPlayer)
    .setLabel("Adicionar")
    .setEmoji("➕")
    .setStyle(ButtonStyle.Secondary);
  const closeButton = new ButtonBuilder()
    .setCustomId(PROPOSTA_SERVICE_BUTTON_IDS.close)
    .setLabel("Fechar Proposta")
    .setEmoji("🔒")
    .setStyle(ButtonStyle.Secondary);

  return new ActionRowBuilder<ButtonBuilder>()
    .setId(120)
    .addComponents(
      claimButton,
      routeButton,
      notifyButton,
      addPlayerButton,
      closeButton,
    );
}

function buildFromStaticContent(
  staticContent: PropostaStaticContent,
  state: PropostaServiceState,
  allowedMentions: PropostaServiceMessagePayload["allowedMentions"],
): PropostaServiceMessagePayload {
  const container = new ContainerBuilder()
    .setId(1)
    .setAccentColor(ASHLAND_COLORS.primary);

  staticContent.headerText.forEach((content, index) => {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setId(10 + index).setContent(content),
    );
  });

  container.addSeparatorComponents(buildV2Separator().setId(50));

  staticContent.fieldText.forEach((content, index) => {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setId(60 + index).setContent(content),
    );
  });

  container
    .addSeparatorComponents(buildV2Separator().setId(90))
    .addTextDisplayComponents(
      new TextDisplayBuilder()
        .setId(STATE_COMPONENT_ID)
        .setContent(buildStateText(state)),
    )
    .addSeparatorComponents(buildV2Separator().setId(110))
    .addActionRowComponents(buildActionRow(state.assignedStaffId !== null));

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions,
  };
}

function componentData(component: unknown): Record<string, unknown> | undefined {
  if (!component || typeof component !== "object") {
    return undefined;
  }

  const serializable = component as { toJSON?: () => unknown };
  const data = typeof serializable.toJSON === "function"
    ? serializable.toJSON()
    : component;

  return data && typeof data === "object"
    ? data as Record<string, unknown>
    : undefined;
}

function extractV2StaticContent(
  components: readonly unknown[],
): PropostaStaticContent | undefined {
  for (const component of components) {
    const container = componentData(component);
    if (container?.type !== ComponentType.Container || !Array.isArray(container.components)) {
      continue;
    }

    const textComponents = container.components.flatMap((child) => {
      const data = componentData(child);
      if (
        data?.type !== ComponentType.TextDisplay ||
        data.id === STATE_COMPONENT_ID ||
        typeof data.content !== "string"
      ) {
        return [];
      }

      return [{ id: typeof data.id === "number" ? data.id : 0, content: data.content }];
    });

    if (textComponents.length > 0) {
      return {
        headerText: textComponents
          .filter(({ id }) => id < 50)
          .map(({ content }) => content),
        fieldText: textComponents
          .filter(({ id }) => id >= 60 && id < 90)
          .map(({ content }) => content),
      };
    }
  }

  return undefined;
}

function extractLegacyStaticContent(
  source: PropostaServiceMessageSource,
): PropostaStaticContent {
  const headerText: string[] = [];
  const fieldSections: string[] = [];

  for (const embed of source.embeds) {
    if (embed.title) {
      headerText.push(buildV2Title(embed.title).toJSON().content);
    }
    if (embed.description) {
      headerText.push(embed.description);
    }

    fieldSections.push(
      ...(embed.fields ?? [])
        .filter(({ name }) => !["Responsável", "Área"].includes(name))
        .map(({ name, value }) => `**${name}**\n${value}`),
    );
  }

  if (source.content?.trim()) {
    headerText.push(`Olá, ${source.content.trim()}!`);
  }

  if (headerText.length === 0 && fieldSections.length === 0) {
    throw new Error("A mensagem principal da proposta não possui apresentação reutilizável.");
  }

  return {
    headerText,
    fieldText: splitSections(fieldSections),
  };
}

export function buildPropostaServiceMessage(
  data: PropostaServiceViewData,
): PropostaServiceMessagePayload {
  return buildFromStaticContent(
    initialStaticContent(data),
    data,
    { users: [data.requesterId] },
  );
}

export function rebuildPropostaServiceMessage(
  source: PropostaServiceMessageSource,
  state: PropostaServiceState,
): PropostaServiceMessagePayload {
  const staticContent = extractV2StaticContent(source.components)
    ?? extractLegacyStaticContent(source);

  return buildFromStaticContent(staticContent, state, { parse: [] });
}
