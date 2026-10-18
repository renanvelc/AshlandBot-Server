import {
  ActionRowBuilder,
  APIEmbedField,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from "discord.js";
import type {
  ServiceAssignment,
  ServiceKind,
} from "../data/serviceAssignmentStore.js";
import { buildDenunciaStatusField } from "./denunciaStatusPresentation.js";
import { PROPOSTA_SERVICE_BUTTON_IDS } from "./propostaServiceView.js";
import { TICKET_SERVICE_BUTTON_IDS } from "./ticketServiceView.js";

const buttonIds: Record<
  ServiceKind,
  { claim: string; route: string; notify: string; addPlayer: string; close: string }
> = {
  ticket: { ...TICKET_SERVICE_BUTTON_IDS },
  proposal: { ...PROPOSTA_SERVICE_BUTTON_IDS },
};

export interface LegacyServiceMessageSource {
  embeds: readonly unknown[];
}

export function buildServiceStateFields(
  assignedStaffId: string | null,
  assignedRoleId: string | null,
): APIEmbedField[] {
  return [
    {
      name: "Responsável",
      value: assignedStaffId ? `<@${assignedStaffId}>` : "Aguardando atendimento",
      inline: true,
    },
    {
      name: "Área",
      value: assignedRoleId ? `<@&${assignedRoleId}>` : "Geral",
      inline: true,
    },
  ];
}

export function buildServiceStateEmbeds(
  message: LegacyServiceMessageSource,
  assignment: ServiceAssignment,
): EmbedBuilder[] {
  if (message.embeds.length === 0) {
    throw new Error("A mensagem principal do atendimento não possui embed.");
  }

  return message.embeds.map((embed, index) => {
    const builder = EmbedBuilder.from(embed as Parameters<typeof EmbedBuilder.from>[0]);
    if (index !== 0) return builder;

    const statusField =
      assignment.ticketType === "denuncia" && assignment.denunciaReportStatus
        ? buildDenunciaStatusField(assignment.denunciaReportStatus)
        : undefined;
    const existingFields = (builder.data.fields ?? [])
      .filter((field) => field.name !== "Responsável" && field.name !== "Área")
      .map((field) => field.name === "Status" && statusField ? statusField : field);

    if (statusField && !existingFields.some((field) => field.name === "Status")) {
      existingFields.push(statusField);
    }
    builder.setFields(
      ...existingFields,
      ...buildServiceStateFields(
        assignment.assignedStaffId,
        assignment.assignedRoleId,
      ),
    );
    return builder;
  });
}

export function buildServiceActionRow(
  serviceKind: ServiceKind,
  assigned: boolean,
): ActionRowBuilder<ButtonBuilder> {
  const ids = buttonIds[serviceKind];
  const closeLabel = serviceKind === "proposal" ? "Fechar Proposta" : "Fechar Ticket";

  const claimButton = new ButtonBuilder()
    .setCustomId(ids.claim)
    .setLabel(assigned ? "✓ Assumido" : "Assumir")
    .setEmoji("✋")
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(assigned);
  const routeButton = new ButtonBuilder()
    .setCustomId(ids.route)
    .setLabel("Encaminhar")
    .setEmoji("➡️")
    .setStyle(ButtonStyle.Secondary);
  const notifyButton = new ButtonBuilder()
    .setCustomId(ids.notify)
    .setLabel("Notificar")
    .setEmoji("🔔")
    .setStyle(ButtonStyle.Secondary);
  const addPlayerButton = new ButtonBuilder()
    .setCustomId(ids.addPlayer)
    .setLabel("Adicionar")
    .setEmoji("➕")
    .setStyle(ButtonStyle.Secondary);
  const closeButton = new ButtonBuilder()
    .setCustomId(ids.close)
    .setLabel(closeLabel)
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
