import {
  ChannelType,
  Message,
  MessageFlags,
  PermissionFlagsBits,
  ThreadAutoArchiveDuration,
} from "discord.js";
import type { Suggestion } from "../data/suggestionStore.js";
import { suggestionStore } from "../data/suggestionStore.js";
import { buildSuggestionView } from "../utils/suggestionView.js";

const SUGGESTION_CONTENT_LIMIT = 4_000;
const OVERSIZED_NOTICE_LIFETIME_MS = 10_000;

const requiredChannelPermissions = [
  [PermissionFlagsBits.ViewChannel, "ViewChannel"],
  [PermissionFlagsBits.SendMessages, "SendMessages"],
  [PermissionFlagsBits.ReadMessageHistory, "ReadMessageHistory"],
  [PermissionFlagsBits.ManageMessages, "ManageMessages"],
  [PermissionFlagsBits.CreatePublicThreads, "CreatePublicThreads"],
  [PermissionFlagsBits.SendMessagesInThreads, "SendMessagesInThreads"],
] as const;

const channelQueues = new Map<string, Promise<void>>();

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requirePersistedSuggestion(
  suggestion: Suggestion | undefined,
  fieldName: string,
): Suggestion {
  if (!suggestion) {
    throw new Error(`Não foi possível persistir ${fieldName}.`);
  }

  return suggestion;
}

async function notifyOversizedSuggestion(message: Message<true>): Promise<void> {
  try {
    const notice = await message.reply({
      content: `Sua sugestão excede o limite de ${SUGGESTION_CONTENT_LIMIT} caracteres e não foi publicada.`,
      allowedMentions: { parse: [], users: [], roles: [], repliedUser: false },
      flags: MessageFlags.SuppressNotifications,
    });

    setTimeout(() => {
      void notice.delete().catch((error: unknown) => {
        console.error(
          `[Sugestões] source=${message.id} etapa=remover-aviso não foi possível remover o aviso temporário:`,
          error,
        );
      });
    }, OVERSIZED_NOTICE_LIFETIME_MS);
  } catch (error) {
    console.error(
      `[Sugestões] source=${message.id} etapa=avisar-limite não foi possível enviar o aviso temporário:`,
      error,
    );
  }
}

async function processSuggestionMessage(message: Message<true>): Promise<void> {
  const configuredGuildId = process.env.GUILD_ID;
  const configuredChannelId = process.env.SUGGESTION_CHANNEL_ID;

  if (
    !configuredGuildId ||
    !configuredChannelId ||
    message.guildId !== configuredGuildId ||
    message.channelId !== configuredChannelId ||
    message.channel.isThread() ||
    message.author.bot ||
    message.webhookId ||
    message.system ||
    message.content.trim().length === 0
  ) {
    console.warn(
      `[Sugestões] source=${message.id} etapa=pré-condições mensagem rejeitada pelo handler.`,
    );
    return;
  }

  if (message.content.length > SUGGESTION_CONTENT_LIMIT) {
    console.warn(
      `[Sugestões] source=${message.id} etapa=validar-conteúdo limite de ${SUGGESTION_CONTENT_LIMIT} caracteres excedido.`,
    );
    await notifyOversizedSuggestion(message);
    return;
  }

  let suggestion: Suggestion | undefined;
  let stage = "criar-registro";

  try {
    const creation = suggestionStore.createOrGetWithResult({
      guildId: message.guildId,
      channelId: message.channelId,
      sourceMessageId: message.id,
      authorId: message.author.id,
      authorDisplayName:
        message.member?.displayName ??
        message.author.globalName ??
        message.author.username,
      content: message.content,
    });

    suggestion = creation.suggestion;

    if (!creation.created) {
      if (suggestion.status === "published") {
        console.info(
          `[Sugestões] source=${message.id} sugestão=${suggestion.id} etapa=deduplicar já publicada; nenhuma cópia criada.`,
        );
      } else {
        console.warn(
          `[Sugestões] source=${message.id} sugestão=${suggestion.id} etapa=deduplicar registro ${suggestion.status}; recuperação adiada.`,
        );
      }
      return;
    }

    stage = "validar-canal";
    if (message.channel.type !== ChannelType.GuildText) {
      throw new Error(
        "O canal configurado não é um canal de texto compatível com public threads.",
      );
    }

    stage = "validar-permissões";
    const permissions = message.channel.permissionsFor(message.client.user);
    const missingPermissions = requiredChannelPermissions
      .filter(([permission]) => !permissions?.has(permission))
      .map(([, name]) => name);

    if (missingPermissions.length > 0) {
      throw new Error(`Permissões ausentes: ${missingPermissions.join(", ")}.`);
    }

    stage = "publicar-mensagem-principal";
    const publishedMessage = await message.channel.send({
      flags: MessageFlags.IsComponentsV2,
      components: buildSuggestionView({
        suggestionId: suggestion.id,
        content: suggestion.content,
        authorId: suggestion.authorId,
        authorDisplayName: suggestion.authorDisplayName,
        createdAt: suggestion.createdAt,
        agree: 0,
        disagree: 0,
        total: 0,
      }),
      allowedMentions: { parse: [], users: [], roles: [], repliedUser: false },
    });

    stage = "persistir-message-id";
    suggestion = requirePersistedSuggestion(
      suggestionStore.updateMessageId(suggestion.id, publishedMessage.id),
      "message_id",
    );

    stage = "criar-thread";
    const thread = await publishedMessage.startThread({
      name: `Discussão da sugestão #${suggestion.id}`,
      autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
      reason: `Discussão pública da sugestão #${suggestion.id}`,
    });

    stage = "persistir-thread-id";
    suggestion = requirePersistedSuggestion(
      suggestionStore.updateThreadId(suggestion.id, thread.id),
      "thread_id",
    );

    stage = "publicar-aviso-thread";
    const threadNotice = await thread.send({
      content:
        `Esta é a discussão oficial da sugestão #${suggestion.id}. ` +
        "\nArgumente, complemente a ideia e compartilhe sua opinião.",
      allowedMentions: { parse: [], users: [], roles: [], repliedUser: false },
    });

    stage = "persistir-thread-notice-message-id";
    suggestion = requirePersistedSuggestion(
      suggestionStore.updateThreadNoticeMessageId(suggestion.id, threadNotice.id),
      "thread_notice_message_id",
    );

    stage = "marcar-published";
    suggestion = requirePersistedSuggestion(
      suggestionStore.markPublished(suggestion.id),
      "status published",
    );

    stage = "excluir-mensagem-original";
    await message.delete();

    console.info(
      `[Sugestões] source=${message.id} sugestão=${suggestion.id} publicada com sucesso.`,
    );
  } catch (error) {
    const details = errorMessage(error);

    if (suggestion) {
      try {
        suggestionStore.markFailed(suggestion.id, `[${stage}] ${details}`);
      } catch (markFailedError) {
        console.error(
          `[Sugestões] source=${message.id} sugestão=${suggestion.id} etapa=mark-failed falha ao persistir o erro:`,
          markFailedError,
        );
      }
    }

    console.error(
      `[Sugestões] source=${message.id} sugestão=${suggestion?.id ?? "indisponível"} etapa=${stage} falhou:`,
      error,
    );
  }
}

export async function handleSuggestionMessage(message: Message<true>): Promise<void> {
  const previous = channelQueues.get(message.channelId) ?? Promise.resolve();
  const queued = previous
    .catch(() => undefined)
    .then(() => processSuggestionMessage(message));

  channelQueues.set(message.channelId, queued);

  try {
    await queued;
  } finally {
    if (channelQueues.get(message.channelId) === queued) {
      channelQueues.delete(message.channelId);
    }
  }
}
