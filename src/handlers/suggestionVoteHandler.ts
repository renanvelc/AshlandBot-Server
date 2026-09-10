import {
  ButtonInteraction,
  MessageFlags,
} from "discord.js";
import type {
  Suggestion,
  SuggestionVoteCounts,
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
const suggestionMessageUpdateQueues = new Map<number, Promise<void>>();

interface SuggestionVoteExecution {
  replyPromise: Promise<unknown>;
  messageUpdatePromise?: Promise<void>;
}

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
    return `Voto registrado: ${nextLabel}.`;
  }

  if (previousVote === nextVote) {
    return "Seu voto foi removido.";
  }

  return `Voto atualizado: ${nextLabel}.`;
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

function replyEphemeral(
  interaction: ButtonInteraction,
  suggestionId: number | "indisponível",
  content: string,
): Promise<unknown> {
  return interaction
    .reply({ content, flags: MessageFlags.Ephemeral })
    .catch((error: unknown) => {
      logVoteError(suggestionId, interaction.user.id, "responder-interação", error);
      throw error;
    });
}

async function followUpVisualFailure(
  interaction: ButtonInteraction,
  suggestionId: number,
): Promise<void> {
  if (!interaction.replied) {
    return;
  }

  try {
    await interaction.followUp({
      content:
        "Seu voto foi salvo, mas a exibição pública não pôde ser atualizada.",
      flags: MessageFlags.Ephemeral,
    });
  } catch (error) {
    logVoteError(suggestionId, interaction.user.id, "avisar-falha-visual", error);
  }
}

async function updateSuggestionMessage(
  interaction: ButtonInteraction,
  suggestion: Suggestion,
  counts: SuggestionVoteCounts,
  replyPromise: Promise<unknown>,
): Promise<void> {
  await replyPromise.catch(() => undefined);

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
    logVoteError(suggestion.id, interaction.user.id, "atualizar-mensagem", error);
    await followUpVisualFailure(interaction, suggestion.id);
  }
}

async function enqueueSuggestionMessageUpdate(
  suggestionId: number,
  task: () => Promise<void>,
): Promise<void> {
  const previous = suggestionMessageUpdateQueues.get(suggestionId) ?? Promise.resolve();
  const queued = previous.catch(() => undefined).then(task);

  suggestionMessageUpdateQueues.set(suggestionId, queued);

  try {
    await queued;
  } finally {
    if (suggestionMessageUpdateQueues.get(suggestionId) === queued) {
      suggestionMessageUpdateQueues.delete(suggestionId);
    }
  }
}

function processSuggestionVoteState(
  interaction: ButtonInteraction,
  parsedVote: ParsedSuggestionVote,
): SuggestionVoteExecution {
  const { suggestionId, vote } = parsedVote;
  let stage = "validar-interação";

  try {
    const suggestion = suggestionStore.getById(suggestionId);
    const invalidReason = validationError(interaction, suggestion);

    if (invalidReason || !suggestion) {
      console.warn(
        `[Sugestões] sugestão=${suggestionId} usuário=${interaction.user.id} etapa=${stage}: ${invalidReason}`,
      );
      return {
        replyPromise: replyEphemeral(
          interaction,
          suggestionId,
          "Não foi possível validar esta votação.",
        ),
      };
    }

    stage = "consultar-voto-anterior";
    const previousVote = suggestionStore.getUserVote(
      suggestionId,
      interaction.user.id,
    )?.vote;

    let counts: SuggestionVoteCounts;

    if (previousVote === vote) {
      stage = "remover-voto";
      counts = suggestionStore.removeVote(suggestionId, interaction.user.id);
    } else {
      stage = previousVote ? "trocar-voto" : "registrar-voto";
      counts = suggestionStore.recordVote(
        suggestionId,
        interaction.user.id,
        vote,
      );
    }

    const feedback = buildVoteFeedback(previousVote, vote);
    const replyPromise = replyEphemeral(interaction, suggestionId, feedback);
    const messageUpdatePromise = enqueueSuggestionMessageUpdate(
      suggestionId,
      () => updateSuggestionMessage(interaction, suggestion, counts, replyPromise),
    );

    return { replyPromise, messageUpdatePromise };
  } catch (error) {
    logVoteError(
      suggestionId,
      interaction.user.id,
      stage,
      errorMessage(error),
    );
    return {
      replyPromise: replyEphemeral(
        interaction,
        suggestionId,
        "Não foi possível registrar seu voto. Tente novamente.",
      ),
    };
  }
}

async function enqueueSuggestionVote<T>(
  suggestionId: number,
  task: () => T,
): Promise<T> {
  const previous = suggestionVoteQueues.get(suggestionId) ?? Promise.resolve();
  const resultPromise = previous
    .catch(() => undefined)
    .then(task);
  const completion = resultPromise.then(
    () => undefined,
    () => undefined,
  );

  suggestionVoteQueues.set(suggestionId, completion);

  try {
    return await resultPromise;
  } finally {
    if (suggestionVoteQueues.get(suggestionId) === completion) {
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
  const parsedVote = parseSuggestionVoteCustomId(interaction.customId);
  const suggestionId = parsedVote?.suggestionId ?? "indisponível";

  try {
    if (!parsedVote) {
      await replyEphemeral(
        interaction,
        "indisponível",
        "Esta interação de votação é inválida.",
      );
      return;
    }

    if (interaction.user.bot) {
      await replyEphemeral(
        interaction,
        parsedVote.suggestionId,
        "Bots não podem votar em sugestões.",
      );
      return;
    }

    const execution = await enqueueSuggestionVote(parsedVote.suggestionId, () =>
      processSuggestionVoteState(interaction, parsedVote),
    );

    await Promise.allSettled([
      execution.replyPromise,
      ...(execution.messageUpdatePromise ? [execution.messageUpdatePromise] : []),
    ]);
  } catch (error) {
    logVoteError(suggestionId, interaction.user.id, "processar-interação", error);
  }
}
