import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  TextDisplayBuilder,
} from "discord.js";
import { truncateEmbedText } from "./discordEmbed.js";
import {
  ASHLAND_COLORS,
  buildV2Separator,
  buildV2Title,
} from "./componentsV2.js";

export type AllowlistReviewStatus = "awaiting_review" | "approved" | "rejected";

export interface AllowlistReviewAnswer {
  question: string;
  answer: string;
}

export interface AllowlistReviewViewData {
  userId: string;
  ticketChannelId: string;
  characterName: string;
  characterAge: string;
  characterHistory: string;
  answers: AllowlistReviewAnswer[];
  status: AllowlistReviewStatus;
  reviewedByUserId?: string;
  rejectionReason?: string;
}

export interface AllowlistReviewMessage {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: { parse: [] };
}

export function formatAllowlistAnswers(answers: AllowlistReviewAnswer[]): string {
  return answers.map((item, index) =>
    `**${index + 1}. ${item.question}**\n${item.answer || "[Sem resposta]"}\n\n`,
  ).join("");
}

export function allowlistReviewHasLongDetails(
  data: Pick<AllowlistReviewViewData, "characterHistory" | "answers">,
): boolean {
  return data.characterHistory.length > 1024 || formatAllowlistAnswers(data.answers).length > 1024;
}

function statusPresentation(data: AllowlistReviewViewData): {
  color: number;
  label: string;
  value: string;
} {
  if (data.status === "approved") {
    return {
      color: ASHLAND_COLORS.success,
      label: "🟢 Status",
      value: data.reviewedByUserId
        ? `Allowlist aprovada por <@${data.reviewedByUserId}>.`
        : "Allowlist aprovada.",
    };
  }

  if (data.status === "rejected") {
    const reason = data.rejectionReason ? `\n\n**Motivo:** ${data.rejectionReason}` : "";
    return {
      color: ASHLAND_COLORS.error,
      label: "🔴 Status",
      value: data.reviewedByUserId
        ? `Allowlist recusada por <@${data.reviewedByUserId}>.${reason}`
        : `Allowlist recusada.${reason}`,
    };
  }

  return {
    color: ASHLAND_COLORS.warning,
    label: "🟡 Status",
    value: "Aguardando análise da Staff",
  };
}

function buildReviewActions(data: AllowlistReviewViewData): ActionRowBuilder<ButtonBuilder> {
  const reviewed = data.status !== "awaiting_review";
  const approveButton = new ButtonBuilder()
    .setCustomId(`allowlist_approve_${data.userId}_${data.ticketChannelId}`)
    .setLabel(reviewed ? "Allowlist Aprovada" : "Aprovar Allowlist")
    .setEmoji("✅")
    .setStyle(ButtonStyle.Success)
    .setDisabled(reviewed);
  const rejectButton = new ButtonBuilder()
    .setCustomId(`allowlist_reject_${data.userId}_${data.ticketChannelId}`)
    .setLabel(reviewed ? "Allowlist Recusada" : "Recusar Allowlist")
    .setEmoji("❌")
    .setStyle(ButtonStyle.Danger)
    .setDisabled(reviewed);

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    approveButton,
    rejectButton,
  );
}

export function buildAllowlistReviewMessage(
  data: AllowlistReviewViewData,
): AllowlistReviewMessage {
  const answersText = formatAllowlistAnswers(data.answers);
  const hasLongDetails = allowlistReviewHasLongDetails(data);
  const history = hasLongDetails
    ? `${truncateEmbedText(data.characterHistory || "[Não informada]", 990)}\n\nConteúdo integral no anexo.`
    : data.characterHistory || "[Não informada]";
  const answers = hasLongDetails
    ? `${truncateEmbedText(answersText || "[Nenhuma resposta registrada]", 990)}\n\nConteúdo integral no anexo.`
    : answersText || "[Nenhuma resposta registrada]";
  const status = statusPresentation(data);

  const container = new ContainerBuilder()
    .setAccentColor(status.color)
    .addTextDisplayComponents(buildV2Title("Allowlist — Aguardando análise"))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `A candidatura de <@${data.userId}> está aguardando análise da Staff.`,
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `**Candidato**\n<@${data.userId}>\nID: \`${data.userId}\`\n\n` +
          `**Nome do personagem**\n${data.characterName || "[Não informado]"}\n\n` +
          `**Idade do personagem**\n${data.characterAge || "[Não informado]"}\n\n` +
          `**História do personagem**\n${history}`,
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `**Respostas do questionário**\n${answers}`,
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`**${status.label}**\n${status.value}`),
    )
    .addSeparatorComponents(buildV2Separator())
    .addActionRowComponents(buildReviewActions(data));

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}
