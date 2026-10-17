import { generateTicketTranscript } from "./ticketTranscript.js";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  TextChannel,
} from "discord.js";
import { allowlistStore } from "../data/allowlistStore.js";
import {
  ServiceAssignment,
  serviceAssignmentStore,
} from "../data/serviceAssignmentStore.js";
import { ticketRankingStore } from "../data/ticketRanking.js";
import { canManageTickets } from "../utils/staff.js";
import { canCloseAllowlist } from "../utils/allowlistVisibility.js";
import { cleanupAllowlistInProgressRole } from "../utils/allowlistRoles.js";
import { enqueueServiceAction } from "../services/serviceActionQueue.js";

type CloseReservation =
  | { reserved: false; error: string }
  | { reserved: true; assignment: ServiceAssignment };

type AllowlistCloseReservation =
  | { reserved: false; error: string }
  | { reserved: true; candidateUserId: string };

const closingAllowlistChannelIds = new Set<string>();

export interface AllowlistCloseDependencies {
  getApplication?: (channelId: string) => ReturnType<typeof allowlistStore.get>;
  markClosed?: (channelId: string) => void;
  generateTranscript?: typeof generateTicketTranscript;
  waitBeforeDelete?: () => Promise<void>;
  cleanupInProgressRole?: typeof cleanupAllowlistInProgressRole;
}

function getTicketType(channel: TextChannel): string {
  return channel.name.split("-")[0] || "ticket";
}

function assignedStaffError(
  assignedStaffId: string | null,
  assignedRoleId: string | null,
): string | undefined {
  if (!assignedStaffId) {
    if (assignedRoleId) {
      return (
        `❌ Este atendimento está aguardando um membro de <@&${assignedRoleId}> ` +
        "assumir antes de poder ser fechado."
      );
    }

    return "❌ Este atendimento precisa ser assumido por um staff antes de ser fechado.";
  }

  return undefined;
}

async function releaseClosing(channelId: string, staffUserId: string): Promise<void> {
  await enqueueServiceAction(channelId, () => {
    serviceAssignmentStore.cancelClosing(channelId, staffUserId);
  });
}

export async function requestCloseTicket(interaction: ButtonInteraction): Promise<void> {
  if (!interaction.inCachedGuild() || interaction.channel?.type !== ChannelType.GuildText) {
    await interaction.reply({
      content: "❌ Esta ação só pode ser utilizada em um atendimento no servidor.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  console.log("[CLOSE]", {
    stage: "request_acknowledged",
    channelId: interaction.channelId,
    userId: interaction.user.id,
  });

  if (!canManageTickets(interaction.member)) {
    await interaction.editReply({
      content: "❌ Apenas a equipe administrativa pode fechar tickets.",
    });
    return;
  }

  const channel = interaction.channel;
  const assignment = await enqueueServiceAction(
    channel.id,
    () => serviceAssignmentStore.getByChannelId(channel.id),
  );

  console.log("[CLOSE]", {
    stage: "request",
    channelId: interaction.channelId,
    userId: interaction.user.id,
    assignedStaffId: assignment?.assignedStaffId ?? null,
    assignedRoleId: assignment?.assignedRoleId ?? null,
  });

  if (
    !assignment ||
    assignment.guildId !== interaction.guildId ||
    assignment.mainMessageId !== interaction.message.id
  ) {
    await interaction.editReply({
      content: "❌ Este atendimento não possui um registro persistente válido.",
    });
    return;
  }

  if (assignment.isClosing) {
    await interaction.editReply({ content: "❌ Este atendimento já está sendo fechado." });
    return;
  }

  const missingAssignmentError = assignedStaffError(
    assignment.assignedStaffId,
    assignment.assignedRoleId,
  );
  if (missingAssignmentError) {
    await interaction.editReply({
      content: missingAssignmentError,
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (assignment.assignedStaffId !== interaction.user.id) {
    await interaction.editReply({
      content:
        `❌ Este atendimento está sendo atendido por <@${assignment.assignedStaffId}>. ` +
        "Somente ele pode fechá-lo ou encaminhá-lo.",
      allowedMentions: { parse: [] },
    });
    return;
  }

  const confirmButton = new ButtonBuilder()
    .setCustomId("ticket_close_confirm")
    .setLabel("Confirmar fechamento")
    .setEmoji("✅")
    .setStyle(ButtonStyle.Danger);

  const cancelButton = new ButtonBuilder()
    .setCustomId("ticket_close_cancel")
    .setLabel("Cancelar")
    .setEmoji("❌")
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder<ButtonBuilder>()
    .addComponents(confirmButton, cancelButton);

  await interaction.editReply({
    content:
      "⚠️ **Tem certeza que deseja fechar este ticket?**\n\n" +
      "Após a confirmação, o canal será encerrado.",
    components: [row],
  });
}

export async function confirmCloseTicket(interaction: ButtonInteraction): Promise<void> {
  if (!interaction.inCachedGuild() || interaction.channel?.type !== ChannelType.GuildText) {
    await interaction.reply({
      content: "❌ Esta ação só pode ser utilizada em um atendimento no servidor.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferUpdate();

  if (!canManageTickets(interaction.member)) {
    await interaction.editReply({
      content: "❌ Apenas a equipe administrativa pode fechar tickets.",
      components: [],
    });
    return;
  }

  const channel = interaction.channel;
  const closeReservation = await enqueueServiceAction<CloseReservation>(channel.id, () => {
    const assignment = serviceAssignmentStore.getByChannelId(channel.id);

    console.log("[CLOSE]", {
      stage: "confirm",
      channelId: interaction.channelId,
      userId: interaction.user.id,
      assignedStaffId: assignment?.assignedStaffId ?? null,
      assignedRoleId: assignment?.assignedRoleId ?? null,
    });

    if (!assignment || assignment.guildId !== interaction.guildId) {
      return {
        reserved: false,
        error: "❌ Este atendimento não possui um registro persistente válido.",
      };
    }

    const missingAssignmentError = assignedStaffError(
      assignment.assignedStaffId,
      assignment.assignedRoleId,
    );
    if (missingAssignmentError) {
      return { reserved: false, error: missingAssignmentError };
    }

    if (assignment.assignedStaffId !== interaction.user.id) {
      return {
        reserved: false,
        error:
          `❌ Este atendimento está sendo atendido por <@${assignment.assignedStaffId}>. ` +
          "Somente ele pode fechá-lo ou encaminhá-lo.",
      };
    }

    const result = serviceAssignmentStore.beginClosing(channel.id, interaction.user.id);
    if (!result.changed) {
      return {
        reserved: false,
        error: result.reason === "active_notification"
          ? "❌ Aguarde a conclusão da notificação do player antes de fechar este atendimento."
          : "❌ Este atendimento já está sendo fechado ou teve o responsável alterado.",
      };
    }

    return { reserved: true, assignment: result.assignment };
  });

  if (!closeReservation.reserved) {
    await interaction.editReply({
      content: closeReservation.error,
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  try {
    await interaction.editReply({
      content: "🗑️ Fechando ticket...",
      components: [],
    });
  } catch (error) {
    await releaseClosing(channel.id, interaction.user.id);
    throw error;
  }

  try {
    await generateTicketTranscript(channel);

    ticketRankingStore.recordClosure({
      ticketChannelId: channel.id,
      guildId: interaction.guildId,
      staffUserId: interaction.user.id,
      ticketType: closeReservation.assignment.ticketType ?? getTicketType(channel),
      ticketCreatedAt: channel.createdAt?.toISOString() ?? null,
    });

    await new Promise((resolve) => setTimeout(resolve, 2_000));

    try {
      await channel.delete();
      serviceAssignmentStore.remove(channel.id);
      allowlistStore.markClosed(channel.id);
    } catch (error) {
      await releaseClosing(channel.id, interaction.user.id);
      console.error(`[Atendimento:${channel.id}] Erro ao apagar ticket:`, error);

      try {
        await interaction.editReply({
          content:
            "❌ O transcript foi gerado, mas não foi possível excluir o canal. " +
            "Verifique as permissões do bot e tente novamente.",
          components: [],
        });
      } catch (responseError) {
        console.error(`[Atendimento:${channel.id}] Erro ao informar falha na exclusão:`, responseError);
      }
    }
  } catch (error) {
    await releaseClosing(channel.id, interaction.user.id);
    console.error(`[Atendimento:${channel.id}] Erro ao gerar transcript:`, error);

    await interaction.editReply({
      content:
        "❌ Não foi possível gerar o transcript. " +
        "O ticket não foi apagado para evitar perda da conversa.",
      components: [],
    });
  }
}

export async function cancelCloseTicket(interaction: ButtonInteraction): Promise<void> {
  await interaction.update({
    content: "❌ Fechamento cancelado.",
    components: [],
  });
}

export async function requestCloseAllowlist(
  interaction: ButtonInteraction,
): Promise<void> {
  if (!interaction.inCachedGuild() || interaction.channel?.type !== ChannelType.GuildText) {
    await interaction.reply({
      content: "❌ Esta ação só pode ser utilizada em uma Allowlist no servidor.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!canCloseAllowlist(interaction.member)) {
    await interaction.editReply({
      content: "❌ Apenas a equipe autorizada da Allowlist pode fechar este canal.",
    });
    return;
  }

  const application = allowlistStore.get(interaction.channel.id);
  if (
    !application ||
    application.guildId !== interaction.guildId ||
    application.status === "closed"
  ) {
    await interaction.editReply({
      content: "❌ Este canal não possui uma Allowlist aberta válida.",
    });
    return;
  }

  const confirmButton = new ButtonBuilder()
    .setCustomId("allowlist_close_confirm")
    .setLabel("Confirmar fechamento")
    .setEmoji("✅")
    .setStyle(ButtonStyle.Danger);
  const cancelButton = new ButtonBuilder()
    .setCustomId("allowlist_close_cancel")
    .setLabel("Cancelar")
    .setEmoji("❌")
    .setStyle(ButtonStyle.Secondary);

  await interaction.editReply({
    content:
      "⚠️ **Tem certeza que deseja fechar esta Allowlist?**\n\n" +
      "Após a confirmação, o canal será encerrado.",
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        confirmButton,
        cancelButton,
      ),
    ],
  });
}

export async function confirmCloseAllowlist(
  interaction: ButtonInteraction,
  dependencies: AllowlistCloseDependencies = {},
): Promise<void> {
  if (!interaction.inCachedGuild() || interaction.channel?.type !== ChannelType.GuildText) {
    await interaction.reply({
      content: "❌ Esta ação só pode ser utilizada em uma Allowlist no servidor.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferUpdate();

  if (!canCloseAllowlist(interaction.member)) {
    await interaction.editReply({
      content: "❌ Apenas a equipe autorizada da Allowlist pode fechar este canal.",
      components: [],
    });
    return;
  }

  const channel = interaction.channel;
  const getApplication = dependencies.getApplication ?? allowlistStore.get.bind(allowlistStore);
  const closeReservation = await enqueueServiceAction<AllowlistCloseReservation>(channel.id, () => {
    const application = getApplication(channel.id);
    if (
      !application ||
      application.guildId !== interaction.guildId ||
      application.status === "closed"
    ) {
      return {
        reserved: false,
        error: "❌ Este canal não possui uma Allowlist aberta válida.",
      };
    }
    if (closingAllowlistChannelIds.has(channel.id)) {
      return {
        reserved: false,
        error: "❌ Esta Allowlist já está sendo fechada.",
      };
    }

    closingAllowlistChannelIds.add(channel.id);
    return { reserved: true, candidateUserId: application.userId };
  });

  if (!closeReservation.reserved) {
    await interaction.editReply({
      content: closeReservation.error,
      components: [],
    });
    return;
  }

  try {
    await interaction.editReply({
      content: "🗑️ Fechando Allowlist...",
      components: [],
    });
  } catch (error) {
    closingAllowlistChannelIds.delete(channel.id);
    throw error;
  }

  try {
    await (dependencies.generateTranscript ?? generateTicketTranscript)(channel);
  } catch (error) {
    console.error(`[Allowlist:${channel.id}] Erro ao gerar transcript:`, error);
    await interaction.editReply({
      content:
        "❌ Não foi possível gerar o transcript. " +
        "A Allowlist não foi apagada para evitar perda da conversa.",
      components: [],
    }).catch(() => undefined);
    closingAllowlistChannelIds.delete(channel.id);
    return;
  }

  const cleanupResult = await (
    dependencies.cleanupInProgressRole ?? cleanupAllowlistInProgressRole
  )(
    interaction.guild,
    closeReservation.candidateUserId,
    process.env.ALLOWLIST_IN_PROGRESS_ROLE_ID,
  );

  if (cleanupResult.status === "configuration_missing") {
    console.error(
      `[Allowlist:${channel.id}] ALLOWLIST_IN_PROGRESS_ROLE_ID não está configurado; o fechamento continuará.`,
    );
  } else if (cleanupResult.status === "member_unavailable") {
    console.warn(
      `[Allowlist:${channel.id}] Candidato ${closeReservation.candidateUserId} não está disponível na guild; o fechamento continuará.`,
      cleanupResult.error,
    );
  } else if (cleanupResult.status === "remove_failed") {
    console.error(
      `[Allowlist:${channel.id}] Falha ao remover o cargo de andamento de ${closeReservation.candidateUserId}; o fechamento continuará:`,
      cleanupResult.error,
    );
  }

  try {
    await (dependencies.waitBeforeDelete ??
      (() => new Promise((resolve) => setTimeout(resolve, 2_000))))();
    await channel.delete();
    (dependencies.markClosed ?? allowlistStore.markClosed.bind(allowlistStore))(channel.id);
  } catch (error) {
    console.error(`[Allowlist:${channel.id}] Erro ao apagar canal:`, error);
    await interaction.editReply({
      content:
        "❌ O transcript foi gerado, mas não foi possível excluir o canal. " +
        "Verifique as permissões do bot e tente novamente.",
      components: [],
    }).catch(() => undefined);
  } finally {
    closingAllowlistChannelIds.delete(channel.id);
  }
}
