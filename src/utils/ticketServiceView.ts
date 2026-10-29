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

export const COMMON_TICKET_TYPES = [
  "suporte",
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
] as const;

export type CommonTicketType = (typeof COMMON_TICKET_TYPES)[number];

export const TICKET_SERVICE_BUTTON_IDS = {
  claim: "ticket_claim",
  route: "ticket_transfer",
  notify: "ticket_notify",
  addPlayer: "ticket_add_player",
  close: "ticket_close",
} as const;

export interface TicketServiceData {
  reason?: string;
  subject?: string;
  description?: string;
  evidence?: string;
  steps?: string;
  location?: string;
  date?: string;
}

export interface TicketServiceState {
  assignedStaffId: string | null;
  assignedRoleId: string | null;
}

export interface TicketServiceViewData extends TicketServiceState {
  type: CommonTicketType;
  requesterMention: string;
  ticketData: TicketServiceData;
}

interface LegacyEmbedLike {
  title?: string | null;
  description?: string | null;
  fields?: readonly { name: string; value: string }[];
}

export interface TicketServiceMessageSource {
  components: readonly unknown[];
  embeds: readonly LegacyEmbedLike[];
}

export interface TicketServiceMessagePayload {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: { parse: [] };
}

interface TicketPresentation {
  title: string;
  introduction: string;
  fields: Array<{ name: string; value: string }>;
}

interface TicketStaticContent {
  headerText: string[];
  fieldText: string[];
}

export function isCommonTicketType(type: string | null): type is CommonTicketType {
  return COMMON_TICKET_TYPES.includes(type as CommonTicketType);
}

function ticketPresentation(
  type: CommonTicketType,
  data: TicketServiceData,
): TicketPresentation {
  const notInformed = "Não informado";
  const commonFields = (subjectLabel = "Assunto") => [
    { name: subjectLabel, value: data.subject ?? notInformed },
    { name: "Descrição", value: data.description ?? notInformed },
  ];

  switch (type) {
    case "suporte":
      return {
        title: "Solicitação de Suporte",
        introduction:
          "Sua solicitação foi registrada. A equipe responsável irá atender você em breve.",
        fields: commonFields(),
      };
    case "bugs":
      return {
        title: "Novo Relatório de Bug",
        introduction:
          "Seu relatório foi registrado e será analisado pela equipe responsável.",
        fields: [
          { name: "Título do bug", value: data.subject ?? notInformed },
          { name: "Onde aconteceu?", value: data.location ?? notInformed },
          { name: "Descrição", value: data.description ?? notInformed },
          { name: "Como reproduzir?", value: data.steps ?? notInformed },
          {
            name: "Evidências",
            value: data.evidence ?? "Nenhuma evidência informada.",
          },
        ],
      };
    case "eventos":
      return {
        title: "Solicitação de Evento",
        introduction:
          "Sua solicitação de evento foi registrada e será analisada pela equipe responsável.",
        fields: [
          { name: "Nome do evento", value: data.subject ?? notInformed },
          { name: "Tipo de evento", value: data.reason ?? notInformed },
          { name: "Data / período", value: data.date ?? notInformed },
          { name: "Descrição", value: data.description ?? notInformed },
          {
            name: "Informações adicionais",
            value: data.evidence ?? "Nenhuma informação adicional.",
          },
        ],
      };
    case "creators":
      return {
        title: "Solicitação de Creator",
        introduction:
          "A solicitação foi registrada e será analisada pela equipe responsável.",
        fields: commonFields(),
      };
    case "lore":
      return {
        title: "Solicitação de Lore",
        introduction:
          "A solicitação relacionada à Lore foi registrada e será analisada pela equipe responsável.",
        fields: commonFields(),
      };
    case "financeiro":
      return {
        title: "Solicitação Financeira",
        introduction:
          "A solicitação financeira foi registrada e será analisada pela equipe responsável.",
        fields: commonFields(),
      };
    case "doacoes":
      return {
        title: "Solicitação de Doação",
        introduction:
          "Sua solicitação relacionada a doações foi registrada e será analisada pela equipe responsável.",
        fields: commonFields(),
      };
    case "ilegal":
      return {
        title: "Atendimento Ilegal",
        introduction:
          "Sua solicitação foi registrada e será analisada pela equipe responsável.",
        fields: commonFields(),
      };
    case "fraternidade":
      return {
        title: "Atendimento — Fraternidade",
        introduction: "Sua solicitação foi registrada e será analisada pela equipe responsável.",
        fields: commonFields(),
      };
    case "universidade":
      return {
        title: "Atendimento — Universidade",
        introduction: "Sua solicitação foi registrada e será analisada pela equipe responsável.",
        fields: commonFields(),
      };
    case "parcerias":
      return {
        title: "Atendimento — Parcerias",
        introduction: "Sua solicitação foi registrada e será analisada pela equipe responsável.",
        fields: commonFields(),
      };
  }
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

function initialStaticContent(data: TicketServiceViewData): TicketStaticContent {
  const presentation = ticketPresentation(
    data.type,
    data.ticketData,
  );
  const fieldSections = presentation.fields.map(
    ({ name, value }) => `**${name}**\n${value}`,
  );
  return {
    headerText: [
      buildV2Title(presentation.title).toJSON().content,
      `Olá, ${data.requesterMention}!\n\n${presentation.introduction}`,
    ],
    fieldText: splitSections(fieldSections),
  };
}

function buildStateText(state: TicketServiceState): string {
  const responsible = state.assignedStaffId
    ? `<@${state.assignedStaffId}>`
    : "Aguardando atendimento";
  const area = state.assignedRoleId ? `<@&${state.assignedRoleId}>` : "Geral";

  return `**Responsável**\n${responsible}\n\n**Área**\n${area}`;
}

function buildActionRow(assigned: boolean): ActionRowBuilder<ButtonBuilder> {
  const claimButton = new ButtonBuilder()
    .setCustomId(TICKET_SERVICE_BUTTON_IDS.claim)
    .setLabel(assigned ? "✓ Assumido" : "Assumir")
    .setEmoji("✋")
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(assigned);
  const routeButton = new ButtonBuilder()
    .setCustomId(TICKET_SERVICE_BUTTON_IDS.route)
    .setLabel("Encaminhar")
    .setEmoji("➡️")
    .setStyle(ButtonStyle.Secondary);
  const notifyButton = new ButtonBuilder()
    .setCustomId(TICKET_SERVICE_BUTTON_IDS.notify)
    .setLabel("Notificar")
    .setEmoji("🔔")
    .setStyle(ButtonStyle.Secondary);
  const addPlayerButton = new ButtonBuilder()
    .setCustomId(TICKET_SERVICE_BUTTON_IDS.addPlayer)
    .setLabel("Adicionar")
    .setEmoji("➕")
    .setStyle(ButtonStyle.Secondary);
  const closeButton = new ButtonBuilder()
    .setCustomId(TICKET_SERVICE_BUTTON_IDS.close)
    .setLabel("Fechar Ticket")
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
  staticContent: TicketStaticContent,
  state: TicketServiceState,
): TicketServiceMessagePayload {
  const container = new ContainerBuilder()
    .setId(1)
    .setAccentColor(ASHLAND_COLORS.primary);

  staticContent.headerText.forEach((content, index) => {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setId(10 + index).setContent(content),
    );
  });

  container
    .addSeparatorComponents(buildV2Separator().setId(50));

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
    allowedMentions: { parse: [] },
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

function removeLegacyUserAndFooter(content: string): string {
  return content
    .split("\n\n")
    .filter((section) => !section.startsWith("**Usuário**\n"))
    .filter((section) => !section.startsWith("-# Ashland Roleplay"))
    .join("\n\n");
}

function extractV2StaticContent(
  components: readonly unknown[],
): TicketStaticContent | undefined {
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
      const usesSectionIds = container.components.some((child) => {
        const data = componentData(child);
        return data?.type === ComponentType.Separator && data.id === 50;
      });

      if (usesSectionIds) {
        return {
          headerText: textComponents
            .filter(({ id }) => id < 50)
            .map(({ content }) => content),
          fieldText: textComponents
            .filter(({ id }) => id >= 60 && id < 90)
            .map(({ content }) => content),
        };
      }

      const [title, introduction, ...legacyFields] = textComponents
        .map(({ content }) => removeLegacyUserAndFooter(content))
        .filter(Boolean);
      return {
        headerText: [title, introduction].filter((content): content is string => Boolean(content)),
        fieldText: legacyFields,
      };
    }
  }

  return undefined;
}

function extractLegacyStaticContent(
  embeds: readonly LegacyEmbedLike[],
): TicketStaticContent {
  const headerText: string[] = [];
  const fieldSections: string[] = [];

  for (const embed of embeds) {
    const requester = (embed.fields ?? [])
      .find(({ name }) => name === "Usuário")
      ?.value;

    if (embed.title) {
      headerText.push(buildV2Title(embed.title).toJSON().content);
    }
    if (requester && !embed.description?.includes(requester)) {
      headerText.push(`Olá, ${requester}!`);
    }
    if (embed.description) {
      headerText.push(embed.description);
    }

    fieldSections.push(
      ...(embed.fields ?? [])
        .filter(({ name }) => !["Usuário", "Responsável", "Área", "Status"].includes(name))
        .map(({ name, value }) => `**${name}**\n${value}`),
    );
  }

  if (headerText.length === 0 && fieldSections.length === 0) {
    throw new Error("A mensagem principal do ticket não possui apresentação reutilizável.");
  }

  return {
    headerText,
    fieldText: splitSections(fieldSections),
  };
}

export function buildTicketServiceMessage(
  data: TicketServiceViewData,
): TicketServiceMessagePayload {
  return buildFromStaticContent(initialStaticContent(data), data);
}

export function rebuildTicketServiceMessage(
  source: TicketServiceMessageSource,
  state: TicketServiceState,
): TicketServiceMessagePayload {
  const staticContent = extractV2StaticContent(source.components)
    ?? extractLegacyStaticContent(source.embeds);

  return buildFromStaticContent(staticContent, state);
}
