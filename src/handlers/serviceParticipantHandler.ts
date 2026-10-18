import {
  ActionRowBuilder,
  ButtonInteraction,
  ChannelType,
  MessageFlags,
  UserSelectMenuBuilder,
  UserSelectMenuInteraction,
} from "discord.js";
import { serviceAssignmentStore } from "../data/serviceAssignmentStore.js";
import {
  addDenunciadoToRegisteredService,
  addPlayerToRegisteredService,
  canAddDenunciado,
  ParticipantAdditionDependencies,
} from "../services/serviceParticipantAddition.js";
import { canManageTickets } from "../utils/staff.js";
import {
  isCommonTicketType,
  TICKET_SERVICE_BUTTON_IDS,
} from "../utils/ticketServiceView.js";
import { PROPOSTA_SERVICE_BUTTON_IDS } from "../utils/propostaServiceView.js";

export const SERVICE_ADD_PLAYER_BUTTON_IDS = {
  ticket: TICKET_SERVICE_BUTTON_IDS.addPlayer,
  proposal: PROPOSTA_SERVICE_BUTTON_IDS.addPlayer,
} as const;

const SELECT_ID_PREFIX = "service_add_player_select:";

export interface ServiceParticipantHandlerDependencies
  extends ParticipantAdditionDependencies {}

export function isServiceAddPlayerButtonCustomId(customId: string): boolean {
  return customId === SERVICE_ADD_PLAYER_BUTTON_IDS.ticket ||
    customId === SERVICE_ADD_PLAYER_BUTTON_IDS.proposal;
}

export function isServiceAddPlayerSelectCustomId(customId: string): boolean {
  return customId.startsWith(SELECT_ID_PREFIX);
}

function expectedServiceKind(customId: string): "ticket" | "proposal" | undefined {
  if (customId === SERVICE_ADD_PLAYER_BUTTON_IDS.ticket) return "ticket";
  if (customId === SERVICE_ADD_PLAYER_BUTTON_IDS.proposal) return "proposal";
  return undefined;
}

async function reject(
  interaction: ButtonInteraction | UserSelectMenuInteraction,
  content: string,
): Promise<void> {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

export async function handleServiceAddPlayerButton(
  interaction: ButtonInteraction,
  dependencies: ServiceParticipantHandlerDependencies = {},
): Promise<void> {
  const serviceKind = expectedServiceKind(interaction.customId);
  if (!serviceKind) return;

  if (
    !interaction.inCachedGuild() ||
    interaction.channel?.type !== ChannelType.GuildText
  ) {
    await reject(interaction, "❌ Esta ação só pode ser utilizada em um atendimento registrado.");
    return;
  }

  const assignment = (dependencies.assignmentStore ?? serviceAssignmentStore)
    .getByChannelId(interaction.channel.id);
  if (
    !assignment ||
    assignment.channelId !== interaction.channel.id ||
    assignment.guildId !== interaction.guildId ||
    assignment.serviceKind !== serviceKind ||
    (serviceKind === "ticket" &&
      assignment.ticketType !== "denuncia" &&
      !isCommonTicketType(assignment.ticketType))
  ) {
    await reject(interaction, "❌ Este atendimento não está registrado ou é inconsistente.");
    return;
  }

  if (assignment.isClosing) {
    await reject(interaction, "❌ Este atendimento já está em processo de fechamento.");
    return;
  }

  const authorized = assignment.ticketType === "denuncia"
    ? canAddDenunciado(interaction.member)
    : (dependencies.canManageTickets ?? canManageTickets)(interaction.member);
  if (interaction.user.bot || !authorized) {
    await reject(interaction, "❌ Você não tem permissão para adicionar membros neste atendimento.");
    return;
  }

  const select = new UserSelectMenuBuilder()
    .setCustomId(`${SELECT_ID_PREFIX}${interaction.user.id}`)
    .setPlaceholder("Selecione um membro")
    .setMinValues(1)
    .setMaxValues(1);

  await interaction.reply({
    content: "Selecione o membro que receberá acesso a este atendimento:",
    components: [new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(select)],
    flags: MessageFlags.Ephemeral,
  });
}

export async function handleServiceAddPlayerSelect(
  interaction: UserSelectMenuInteraction,
  dependencies: ServiceParticipantHandlerDependencies = {},
): Promise<void> {
  if (!isServiceAddPlayerSelectCustomId(interaction.customId)) return;

  const initiatingStaffId = interaction.customId.slice(SELECT_ID_PREFIX.length);
  if (!initiatingStaffId || interaction.user.id !== initiatingStaffId) {
    await reject(interaction, "❌ Apenas quem iniciou esta seleção pode concluí-la.");
    return;
  }

  if (interaction.values.length !== 1 || interaction.users.size !== 1) {
    await interaction.update({
      content: "❌ Selecione exatamente um membro.",
      components: [],
    });
    return;
  }

  const selectedUserId = interaction.values[0];
  const selectedUser = selectedUserId ? interaction.users.get(selectedUserId) : undefined;
  if (!selectedUser) {
    await interaction.update({
      content: "❌ Selecione um membro válido do servidor.",
      components: [],
    });
    return;
  }

  const respond = async (content: string) => {
    await interaction.update({ content, components: [] });
  };

  const assignment = interaction.channelId
    ? (dependencies.assignmentStore ?? serviceAssignmentStore)
        .getByChannelId(interaction.channelId)
    : undefined;
  if (assignment?.serviceKind === "ticket" && assignment.ticketType === "denuncia") {
    await addDenunciadoToRegisteredService(interaction, selectedUser, respond, dependencies);
    return;
  }

  await addPlayerToRegisteredService(interaction, selectedUser, respond, dependencies);
}
