import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
} from "discord.js";
import type { SuggestionVoteCounts } from "../data/suggestionStore.js";

const TEXT_DISPLAY_CONTENT_LIMIT = 4_000;
const SUGGESTION_ACCENT_COLOR = 0x8b0000;

interface SuggestionPresentationData {
  suggestionId: number;
  content: string;
  authorId: string;
  authorDisplayName: string;
}

export interface SuggestionViewData
  extends SuggestionPresentationData,
    SuggestionVoteCounts {
  createdAt: string | Date;
}

function requirePositiveInteger(value: number, fieldName: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${fieldName} must be a positive safe integer.`);
  }
}

function requireNonNegativeInteger(value: number, fieldName: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${fieldName} must be a non-negative safe integer.`);
  }
}

function validatePresentationData(data: SuggestionPresentationData): void {
  requirePositiveInteger(data.suggestionId, "suggestionId");

  if (!/^\d{17,20}$/.test(data.authorId)) {
    throw new RangeError("authorId must be a valid Discord snowflake.");
  }

  if (data.authorDisplayName.length === 0) {
    throw new RangeError("authorDisplayName cannot be empty.");
  }

  if (data.content.length === 0) {
    throw new RangeError("content cannot be empty.");
  }

  if (data.content.length > TEXT_DISPLAY_CONTENT_LIMIT) {
    throw new RangeError(
      `content cannot exceed ${TEXT_DISPLAY_CONTENT_LIMIT} characters in a TextDisplay component.`,
    );
  }
}

function validateVoteCounts(counts: SuggestionVoteCounts): void {
  requireNonNegativeInteger(counts.agree, "agree");
  requireNonNegativeInteger(counts.disagree, "disagree");
  requireNonNegativeInteger(counts.total, "total");

  if (counts.total !== counts.agree + counts.disagree) {
    throw new RangeError("total must equal agree plus disagree.");
  }
}

function calculatePercentage(votes: number, total: number): number {
  return total === 0 ? 0 : Math.round((votes / total) * 100);
}

function toUnixTimestamp(createdAt: string | Date): number {
  const normalizedDate =
    typeof createdAt === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(createdAt)
      ? `${createdAt.replace(" ", "T")}Z`
      : createdAt;
  const milliseconds = new Date(normalizedDate).getTime();

  if (!Number.isFinite(milliseconds)) {
    throw new RangeError("createdAt must be a valid date.");
  }

  return Math.floor(milliseconds / 1_000);
}

function buildAuthorText(
  authorId: string,
  authorDisplayName: string,
  unixTimestamp: number,
): string {
  const author = `Enviada por <@${authorId}>`;
  return `${author} • <t:${unixTimestamp}:f>`;
}

function buildVoteRows(
  suggestionId: number,
  counts: SuggestionVoteCounts,
): [ActionRowBuilder<ButtonBuilder>, ActionRowBuilder<ButtonBuilder>] {
  const agreePercentage = calculatePercentage(counts.agree, counts.total);
  const disagreePercentage = calculatePercentage(counts.disagree, counts.total);

  const agreeButton = new ButtonBuilder()
    .setCustomId(`suggestion:vote:agree:${suggestionId}`)
    .setLabel(`Concorda ${agreePercentage}% • ${counts.agree}`)
    .setStyle(ButtonStyle.Success);

  const disagreeButton = new ButtonBuilder()
    .setCustomId(`suggestion:vote:disagree:${suggestionId}`)
    .setLabel(`Discorda ${disagreePercentage}% • ${counts.disagree}`)
    .setStyle(ButtonStyle.Danger);

  const totalButton = new ButtonBuilder()
    .setCustomId(`suggestion:total:${suggestionId}`)
    .setLabel(`Total de votos ${counts.total}`)
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(true);

  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(agreeButton, disagreeButton),
    new ActionRowBuilder<ButtonBuilder>().addComponents(totalButton),
  ];
}

export function buildSuggestionView(data: SuggestionViewData): ContainerBuilder[] {
  validatePresentationData(data);
  validateVoteCounts(data);

  const unixTimestamp = toUnixTimestamp(data.createdAt);
  const [voteRow, totalRow] = buildVoteRows(data.suggestionId, data);

  const container = new ContainerBuilder()
    .setAccentColor(SUGGESTION_ACCENT_COLOR)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## Sugestão #${data.suggestionId}`),
    )
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(data.content))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true))
    .addActionRowComponents(voteRow, totalRow)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        buildAuthorText(data.authorId, data.authorDisplayName, unixTimestamp),
      ),
    );

  return [container];
}
