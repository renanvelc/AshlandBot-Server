import {
  ButtonInteraction,
  MessageFlags,
} from "discord.js";
import type {
  Suggestion,
  SuggestionVoteType,
} from "../data/suggestionStore.js";
import { suggestionStore } from "../data/suggestionStore.js";
import { buildSuggestionView } from "../utils/suggestionView.js";

const suggestionVoteCustomIdPattern =
  /^suggestion:vote:(agree|disagree):([1-9]\d*)$/;

interface ParsedSuggestionVote {
  suggestionId: number;
  vote: SuggestionVoteType;
}

const suggestionVoteQueues = new Map<number, Promise<void>>();

function parseSuggestionVoteCustomId(customId: string): ParsedSuggestionVote | undefined {
  const match = suggestionVoteCustomIdPattern.exec(customId);

  if (!match) {
    return undefined;
  }

  const suggestionId = Number(match[2]);

  if (!Number.isSafeInteger(suggestionId) || suggestionId <= 0) {
    return undefined;
  }

  return {
    suggestionId,
    vote: match[1] === "agree" ? "agree" : "disagree",
  };
}

function voteLabel(vote: SuggestionVoteType): "Concorda" | "Discorda" {
  return vote === "agree" ? "Concorda" : "Discorda";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function validationError(
  interaction: ButtonInteraction,
  suggestion: Suggestion | undefined,
): string | undefined {
  if (!suggestion) {
    return "A sugestão informada não existe.";
  }

  if (!interaction.guildId) {
    return "Esta votação só pode ser realizada dentro do servidor.";
  }

  if (suggestion.guildId !== interaction.guildId) {
    return "A sugestão não pertence a este servidor.";
  }

  if (suggestion.channelId !== interaction.channelId) {
    return "A votação não pertence a este canal.";
  }

  if (!suggestion.messageId || suggestion.messageId !== interaction.message.id) {
    return "Esta não é a mensagem principal persistida da sugestão.";
  }

  if (suggestion.status !== "published") {
    return "Esta sugestão ainda não está disponível para votação.";
  }

  return undefined;
}

function buildVoteFeedback(
  previousVote: SuggestionVoteType | undefined,
  nextVote: SuggestionVoteType,
): string {
  const nextLabel = voteLabel(nextVote);

  if (!previousVote) {
    return `Seu voto foi registrado como ${nextLabel}.`;
  }

  if (previousVote === nextVote) {
    return `Você já votou em ${nextLabel} nesta sugestão.`;
  }

  return `Seu voto foi alterado para ${nextLabel}.`;
}

function logVoteError(
  suggestionId: number | "indisponível",
  userId: string,
  stage: string,
  error: unknown,
): void {
  console.error(
    `[Sugestões] sugestão=${suggestionId} usuário=${userId} etapa=${stage}:`,
    error,
  );
}

async function editFeedback(
  interaction: ButtonInteraction,
  suggestionId: number | "indisponível",
  content: string,
): Promise<void> {
  try {
    await interaction.editReply({ content });
  } catch (error) {
    logVoteError(suggestionId, interaction.user.id, "responder-interação", error);
  }
}

async function processSuggestionVote(
  interaction: ButtonInteraction,
  parsedVote: ParsedSuggestionVote,
): Promise<void> {
  const { suggestionId, vote } = parsedVote;
  let stage = "validar-interação";

  try {
    const suggestion = suggestionStore.getById(suggestionId);
    const invalidReason = validationError(interaction, suggestion);

    if (invalidReason || !suggestion) {
      console.warn(
        `[Sugestões] sugestão=${suggestionId} usuário=${interaction.user.id} etapa=${stage}: ${invalidReason}`,
      );
      await editFeedback(
        interaction,
        suggestionId,
        "Não foi possível validar esta votação.",
      );
      return;
    }

    stage = "consultar-voto-anterior";
    const previousVote = suggestionStore.getUserVote(
      suggestionId,
      interaction.user.id,
    )?.vote;

    stage = "registrar-voto";
    const counts = suggestionStore.recordVote(
      suggestionId,
      interaction.user.id,
      vote,
    );
    const feedback = buildVoteFeedback(previousVote, vote);

    stage = "atualizar-mensagem";
    try {
      await interaction.message.edit({
        components: buildSuggestionView({
          suggestionId: suggestion.id,
          content: suggestion.content,
          authorId: suggestion.authorId,
          authorDisplayName: suggestion.authorDisplayName,
          createdAt: suggestion.createdAt,
          agree: counts.agree,
          disagree: counts.disagree,
          total: counts.total,
        }),
      });
    } catch (error) {
      logVoteError(suggestionId, interaction.user.id, stage, error);
      await editFeedback(
        interaction,
        suggestionId,
        `${feedback} O voto foi salvo, mas a exibição pode estar temporariamente desatualizada.`,
      );
      return;
    }

    stage = "responder-interação";
    await editFeedback(interaction, suggestionId, feedback);
  } catch (error) {
    logVoteError(
      suggestionId,
      interaction.user.id,
      stage,
      errorMessage(error),
    );
    await editFeedback(
      interaction,
      suggestionId,
      "Não foi possível registrar seu voto. Tente novamente.",
    );
  }
}

async function enqueueSuggestionVote(
  suggestionId: number,
  task: () => Promise<void>,
): Promise<void> {
  const previous = suggestionVoteQueues.get(suggestionId) ?? Promise.resolve();
  const queued = previous
    .catch(() => undefined)
    .then(task);

  suggestionVoteQueues.set(suggestionId, queued);

  try {
    await queued;
  } finally {
    if (suggestionVoteQueues.get(suggestionId) === queued) {
      suggestionVoteQueues.delete(suggestionId);
    }
  }
}

export function isSuggestionVoteCustomId(customId: string): boolean {
  return parseSuggestionVoteCustomId(customId) !== undefined;
}

export async function handleSuggestionVoteButton(
  interaction: ButtonInteraction,
): Promise<void> {
  let parsedVote: ParsedSuggestionVote | undefined;

  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    parsedVote = parseSuggestionVoteCustomId(interaction.customId);

    if (!parsedVote) {
      await editFeedback(
        interaction,
        "indisponível",
        "Esta interação de votação é inválida.",
      );
      return;
    }

    if (interaction.user.bot) {
      await editFeedback(
        interaction,
        parsedVote.suggestionId,
        "Bots não podem votar em sugestões.",
      );
      return;
    }

    const voteToProcess = parsedVote;
    await enqueueSuggestionVote(voteToProcess.suggestionId, () =>
      processSuggestionVote(interaction, voteToProcess),
    );
  } catch (error) {
    const suggestionId = parsedVote?.suggestionId ?? "indisponível";
    logVoteError(suggestionId, interaction.user.id, "deferir-interação", error);

    if (interaction.deferred || interaction.replied) {
      await editFeedback(
        interaction,
        suggestionId,
        "Não foi possível processar seu voto. Tente novamente.",
      );
    }
  }
}
