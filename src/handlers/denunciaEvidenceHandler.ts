import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  EmbedBuilder,
  Message,
  MessageFlags,
} from "discord.js";
import {
  denunciaEvidenceStore,
  DenunciaEvidenceStore,
  NewDenunciaEvidence,
} from "../data/denunciaEvidenceStore.js";
import { serviceAssignmentStore } from "../data/serviceAssignmentStore.js";

const FINALIZE_PREFIX = "denuncia_evidence:finalize:";
const finalizePattern = /^denuncia_evidence:finalize:([A-Za-z0-9-]{1,128})$/;
const videoExtensions = new Set([
  "3gp", "avi", "flv", "m4v", "mkv", "mov", "mp4", "mpeg", "mpg", "webm", "wmv",
]);
const supportedImageContentTypes = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export interface EvidenceAttachmentInput {
  id: string;
  name: string | null;
  contentType: string | null;
  size: number;
  url: string;
}

export interface EvidenceMessageInput {
  messageId: string;
  channelId: string;
  guildId: string;
  authorId: string;
  content: string;
  attachments: EvidenceAttachmentInput[];
}

export function buildDenunciaEvidenceCollectionMessage(reportId: string) {
  const embed = new EmbedBuilder()
    .setTitle("Envio de provas")
    .setDescription(
      "Sua denúncia foi registrada com sucesso.\n\n" +
      "Agora envie neste canal todas as provas relacionadas ao ocorrido.\n\n" +
      "• Prints e imagens podem ser enviados diretamente neste ticket.\n" +
      "• Vídeos ou gravações devem ser enviados por link, usando serviços como Medal, YouTube, Streamable ou Google Drive.\n" +
      "• Você pode enviar quantas mensagens forem necessárias.\n\n" +
      "Quando terminar, clique em “Finalizar envio de provas”.\n\n" +
      "⚠️ É necessário enviar pelo menos uma prova válida para que a denúncia possa ser analisada.",
    )
    .setColor(0xFEE75C);

  const button = new ButtonBuilder()
    .setCustomId(`${FINALIZE_PREFIX}${reportId}`)
    .setLabel("Finalizar envio de provas")
    .setEmoji("✅")
    .setStyle(ButtonStyle.Success);

  return {
    embeds: [embed],
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)],
  };
}

export function extractHttpUrls(content: string): string[] {
  const candidates = content.match(/https?:\/\/[^\s<>]+/giu) ?? [];
  const unique = new Set<string>();
  for (const candidate of candidates) {
    const normalized = candidate.replace(/[.,!?;:]+$/u, "");
    try {
      const parsed = new URL(normalized);
      if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname) {
        unique.add(normalized);
      }
    } catch {
      // Texto parecido com URL, mas inválido.
    }
  }
  return [...unique];
}

export function isVideoAttachment(attachment: EvidenceAttachmentInput): boolean {
  if (attachment.contentType?.toLowerCase().startsWith("video/")) return true;
  const filename = attachment.name?.toLowerCase() ?? "";
  const extension = filename.includes(".") ? filename.split(".").pop() ?? "" : "";
  return videoExtensions.has(extension);
}

export function isSupportedImageAttachment(
  attachment: EvidenceAttachmentInput,
): boolean {
  const contentType = attachment.contentType
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  return contentType !== undefined && supportedImageContentTypes.has(contentType);
}

export function collectEvidenceForMessage(
  input: EvidenceMessageInput,
  dependencies: {
    evidenceStore?: DenunciaEvidenceStore;
    assignmentStore?: Pick<typeof serviceAssignmentStore, "getByChannelId">;
  } = {},
) {
  const assignmentStore = dependencies.assignmentStore ?? serviceAssignmentStore;
  const evidenceStore = dependencies.evidenceStore ?? denunciaEvidenceStore;
  const assignment = assignmentStore.getByChannelId(input.channelId);

  if (
    !assignment ||
    assignment.serviceKind !== "ticket" ||
    assignment.ticketType !== "denuncia" ||
    !assignment.denunciaReportId ||
    assignment.guildId !== input.guildId
  ) {
    return {
      handled: false,
      inserted: 0,
      videoRejected: false,
      unsupportedAttachmentRejected: false,
    };
  }

  const report = evidenceStore.getReportById(assignment.denunciaReportId);
  if (
    !report ||
    report.ticketChannelId !== input.channelId ||
    report.guildId !== input.guildId ||
    report.authorId !== input.authorId ||
    report.evidenceState !== "COLLECTING"
  ) {
    return {
      handled: true,
      inserted: 0,
      videoRejected: false,
      unsupportedAttachmentRejected: false,
    };
  }

  let videoRejected = false;
  let unsupportedAttachmentRejected = false;
  const items: NewDenunciaEvidence[] = [];
  for (const attachment of input.attachments) {
    if (isVideoAttachment(attachment)) {
      videoRejected = true;
      continue;
    }
    if (!isSupportedImageAttachment(attachment)) {
      unsupportedAttachmentRejected = true;
      continue;
    }
    if (!attachment.id || !attachment.url) continue;
    items.push({
      sourceMessageId: input.messageId,
      sourceAttachmentId: attachment.id,
      evidenceType: "ATTACHMENT",
      evidenceUrl: attachment.url,
      filename: attachment.name,
      contentType: attachment.contentType,
      sizeBytes: attachment.size,
    });
  }

  for (const url of extractHttpUrls(input.content)) {
    items.push({
      sourceMessageId: input.messageId,
      evidenceType: "LINK",
      evidenceUrl: url,
    });
  }

  if (items.length === 0) {
    return {
      handled: true,
      inserted: 0,
      videoRejected,
      unsupportedAttachmentRejected,
    };
  }
  const result = evidenceStore.addEvidence({
    reportId: report.reportId,
    ticketChannelId: input.channelId,
    guildId: input.guildId,
    authorId: input.authorId,
  }, items);

  return {
    handled: true,
    inserted: result.kind === "recorded" ? result.inserted : 0,
    videoRejected,
    unsupportedAttachmentRejected,
  };
}

export async function handleDenunciaEvidenceMessage(
  message: Message,
  dependencies: {
    evidenceStore?: DenunciaEvidenceStore;
    assignmentStore?: Pick<typeof serviceAssignmentStore, "getByChannelId">;
  } = {},
): Promise<boolean> {
  const result = collectEvidenceForMessage({
    messageId: message.id,
    channelId: message.channelId,
    guildId: message.guildId ?? "",
    authorId: message.author.id,
    content: message.content,
    attachments: [...message.attachments.values()].map((attachment) => ({
      id: attachment.id,
      name: attachment.name,
      contentType: attachment.contentType,
      size: attachment.size,
      url: attachment.url,
    })),
  }, dependencies);

  if (result.unsupportedAttachmentRejected) {
    await message.reply(
      "\u26a0\ufe0f Este tipo de arquivo n\u00e3o \u00e9 aceito como prova. Envie prints/imagens diretamente no ticket. Para v\u00eddeos ou grava\u00e7\u00f5es, envie um link.",
    );
  } else if (result.videoRejected) {
    await message.reply(
      "Para vídeos e gravações, envie um link para Medal, YouTube, Streamable, Google Drive ou outro serviço de hospedagem.",
    );
  }
  return result.handled;
}

export function isDenunciaEvidenceFinalizeCustomId(customId: string): boolean {
  return finalizePattern.test(customId);
}

export function finalizeEvidenceForInteraction(
  input: {
    reportId: string;
    ticketChannelId: string;
    guildId: string;
    userId: string;
    messageId: string;
  },
  dependencies: {
    evidenceStore?: DenunciaEvidenceStore;
    assignmentStore?: Pick<typeof serviceAssignmentStore, "getByChannelId">;
  } = {},
) {
  const assignmentStore = dependencies.assignmentStore ?? serviceAssignmentStore;
  const evidenceStore = dependencies.evidenceStore ?? denunciaEvidenceStore;
  const assignment = assignmentStore.getByChannelId(input.ticketChannelId);
  const report = evidenceStore.getReportById(input.reportId);
  if (
    !assignment ||
    assignment.serviceKind !== "ticket" ||
    assignment.ticketType !== "denuncia" ||
    assignment.denunciaReportId !== input.reportId ||
    assignment.guildId !== input.guildId ||
    !report ||
    report.ticketChannelId !== input.ticketChannelId ||
    report.guildId !== input.guildId ||
    report.authorId !== input.userId ||
    report.evidenceCollectionMessageId !== input.messageId
  ) {
    return { kind: "invalid_context" } as const;
  }

  return evidenceStore.finalize({
    reportId: input.reportId,
    ticketChannelId: input.ticketChannelId,
    guildId: input.guildId,
    authorId: input.userId,
  });
}

async function ephemeral(interaction: ButtonInteraction, content: string): Promise<void> {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

export async function handleDenunciaEvidenceFinalizeButton(
  interaction: ButtonInteraction,
): Promise<void> {
  const match = finalizePattern.exec(interaction.customId);
  if (!match) return;
  const reportId = match[1];

  if (!interaction.guildId || !interaction.channelId) {
    await ephemeral(interaction, "❌ Esta ação só pode ser utilizada no ticket da denúncia.");
    return;
  }

  const result = finalizeEvidenceForInteraction({
    reportId,
    ticketChannelId: interaction.channelId,
    guildId: interaction.guildId,
    userId: interaction.user.id,
    messageId: interaction.message.id,
  });
  if (result.kind === "invalid_context") {
    await ephemeral(interaction, "❌ Você não pode finalizar o envio de provas desta denúncia.");
    return;
  }

  if (result.kind === "no_evidence") {
    await ephemeral(
      interaction,
      "⚠️ Nenhuma prova foi enviada.\n\nPara prosseguir com a denúncia, envie pelo menos uma evidência do ocorrido, como um print, imagem ou link para vídeo/gravação.",
    );
    return;
  }
  if (result.kind !== "finalized") {
    await ephemeral(interaction, "⚠️ O envio de provas desta denúncia já foi finalizado ou não está disponível.");
    return;
  }

  const finalizedEmbed = new EmbedBuilder()
    .setTitle("✅ Provas finalizadas")
    .setDescription(
      `Foram recebidas ${result.evidenceCount} evidências para esta denúncia.\n\n` +
      "O material está pronto para ser encaminhado à equipe responsável.",
    )
    .setColor(0x57F287);

  await interaction.update({ embeds: [finalizedEmbed], components: [] });
}
