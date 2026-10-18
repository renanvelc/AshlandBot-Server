import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  TextDisplayBuilder,
} from "discord.js";
import type { DenunciaReportStatus } from "../data/serviceAssignmentStore.js";
import {
  ASHLAND_COLORS,
  buildV2Separator,
  buildV2Title,
} from "./componentsV2.js";
import { DENUNCIA_STATUS_LABELS } from "./denunciaStatusPresentation.js";
import { TICKET_SERVICE_BUTTON_IDS } from "./ticketServiceView.js";

export interface DenunciaServiceViewData {
  authorId: string;
  involved: string;
  approximateDate: string;
  description: string;
  reportStatus: DenunciaReportStatus;
  assignedStaffId: string | null;
  assignedRoleId: string | null;
}

export interface DenunciaServiceMessagePayload {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: {
    parse: [];
    users: string[];
    roles: string[];
  };
}

function buildReportText(data: DenunciaServiceViewData): string {
  return [
    `**ID/nome dos envolvidos**\n${data.involved}`,
    `**Data e horário aproximados**\n${data.approximateDate}`,
    `**Descrição do ocorrido**\n${data.description}`,
  ].join("\n\n");
}

function buildStateText(data: DenunciaServiceViewData): string {
  const responsible = data.assignedStaffId
    ? `<@${data.assignedStaffId}>`
    : "Aguardando atendimento";
  const area = data.assignedRoleId
    ? `<@&${data.assignedRoleId}>`
    : "Não encaminhada";

  return [
    `**Status**\n${DENUNCIA_STATUS_LABELS[data.reportStatus]}`,
    `**Responsável**\n${responsible}`,
    `**Área**\n${area}`,
  ].join("\n\n");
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

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    claimButton,
    routeButton,
    notifyButton,
    addPlayerButton,
    closeButton,
  );
}

export function buildDenunciaServiceMessage(
  data: DenunciaServiceViewData,
): DenunciaServiceMessagePayload {
  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.error)
    .addTextDisplayComponents(buildV2Title("Nova Denúncia"))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `Olá, <@${data.authorId}>!\n\n` +
          "Sua denúncia foi registrada. Confira abaixo as informações enviadas.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(buildReportText(data)),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(buildStateText(data)),
    )
    .addSeparatorComponents(buildV2Separator())
    .addActionRowComponents(buildActionRow(data.assignedStaffId !== null));

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: {
      parse: [],
      users: data.assignedStaffId
        ? [...new Set([data.authorId, data.assignedStaffId])]
        : [data.authorId],
      roles: data.assignedRoleId ? [data.assignedRoleId] : [],
    },
  };
}
