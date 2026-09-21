import {
  AttachmentBuilder,
  TextChannel,
  Message,
  Collection,
  ComponentType,
} from "discord.js";

import { allowlistStore } from "../data/allowlistStore.js";

function componentData(component: unknown): Record<string, unknown> | undefined {
  if (!component || typeof component !== "object") {
    return undefined;
  }

  const serializable = component as { toJSON?: () => unknown };
  const data = typeof serializable.toJSON === "function"
    ? serializable.toJSON()
    : component;

  return data && typeof data === "object"
    ? data as Record<string, unknown>
    : undefined;
}

export function extractTextDisplayContent(components: readonly unknown[]): string[] {
  const content: string[] = [];

  const visit = (component: unknown): void => {
    const data = componentData(component);
    if (!data) {
      return;
    }

    if (data.type === ComponentType.TextDisplay && typeof data.content === "string") {
      content.push(data.content);
    }

    if (Array.isArray(data.components)) {
      data.components.forEach(visit);
    }
  };

  components.forEach(visit);
  return content;
}

interface TranscriptEmbed {
  title?: string | null;
  description?: string | null;
  url?: string | null;
}

export function serializeTranscriptEmbeds(embeds: readonly TranscriptEmbed[]): string {
  if (embeds.length === 0) {
    return "";
  }

  let output = "\nEmbeds:\n";
  for (const embed of embeds) {
    if (embed.title) {
      output += `Título: ${embed.title}\n`;
    }
    if (embed.description) {
      output += `Descrição: ${embed.description}\n`;
    }
    if (embed.url) {
      output += `URL: ${embed.url}\n`;
    }
  }

  return output;
}

export async function generateTicketTranscript(
  ticketChannel: TextChannel
) {
  const logChannelId = process.env.LOG_CHANNEL_ID;

  if (!logChannelId) {
    throw new Error(
      "LOG_CHANNEL_ID não foi configurado no arquivo .env"
    );
  }

  const logChannel =
    ticketChannel.guild.channels.cache.get(logChannelId);

  if (!logChannel || !logChannel.isTextBased()) {
    throw new Error(
      "Canal de logs não encontrado ou não é um canal de texto."
    );
  }

  // ==========================================
  // BUSCAR TODAS AS MENSAGENS
  // ==========================================

  const allMessages: Message[] = [];

let lastMessageId: string | undefined;

while (true) {
  const options: {
    limit: number;
    before?: string;
  } = {
    limit: 100,
  };

  if (lastMessageId) {
    options.before = lastMessageId;
  }

  const messages: Collection<string, Message> =
    await ticketChannel.messages.fetch(options);

  if (messages.size === 0) {
    break;
  }

  allMessages.push(...messages.values());

  lastMessageId = messages.last()?.id;

  if (messages.size < 100) {
    break;
  }
}

  // Colocar da mais antiga para a mais recente
  allMessages.sort(
    (a, b) =>
      a.createdTimestamp - b.createdTimestamp
  );

  // ==========================================
  // CABEÇALHO
  // ==========================================

  let transcript = "";

  transcript += "========================================\n";
  transcript += "        TRANSCRIPT DO TICKET\n";
  transcript += "========================================\n\n";

  transcript += `Ticket: ${ticketChannel.name}\n`;
  transcript += `Servidor: ${ticketChannel.guild.name}\n`;
  transcript += `Encerrado em: ${new Date().toLocaleString(
    "pt-BR"
  )}\n`;

  transcript += "\n----------------------------------------\n";
  transcript += "MENSAGENS\n";
  transcript += "----------------------------------------\n\n";

    // ==========================================
  // MENSAGENS
  // ==========================================

  for (const message of allMessages) {

    const date = new Date(message.createdTimestamp);

    const time = date.toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

    const author =
      message.author?.tag ?? "Usuário desconhecido";

    transcript += `[${time}] ${author}\n`;

    // ------------------------------------------
    // CONTEÚDO
    // ------------------------------------------

    const componentText = extractTextDisplayContent(message.components);

    if (
      message.content &&
      message.content.trim() !== ""
    ) {
      transcript += `${message.content}\n`;
    } else if (componentText.length > 0) {
      transcript += `${componentText.join("\n\n")}\n`;
    } else {
      transcript += "[Mensagem sem texto]\n";
    }

    // ------------------------------------------
    // ANEXOS
    // ------------------------------------------

    if (message.attachments.size > 0) {

      transcript += "\nAnexos:\n";

      for (const attachment of message.attachments.values()) {

        transcript +=
          `- ${attachment.name ?? "arquivo"}\n`;

        transcript +=
          `  ${attachment.url}\n`;
      }
    }

    // ------------------------------------------
    // EMBEDS
    // ------------------------------------------

    transcript += serializeTranscriptEmbeds(message.embeds);

    transcript += "\n";
  }

  // ==========================================
  // RESPOSTAS DA ALLOWLIST
  // ==========================================

  const answers = allowlistStore.getAnswers(ticketChannel.id);

  if (answers && answers.length > 0) {

    transcript += "\n";
    transcript += "========================================\n";
    transcript += "     RESPOSTAS DA ALLOWLIST\n";
    transcript += "========================================\n\n";

    answers.forEach((item, index) => {

      transcript +=
        `PERGUNTA ${index + 1}\n`;

      transcript +=
        `${item.question}\n\n`;

      transcript +=
        "RESPOSTA:\n";

      transcript +=
        `${item.answer}\n\n`;

      transcript +=
        "----------------------------------------\n\n";
    });
  }

  // ==========================================
  // RODAPÉ
  // ==========================================

  transcript += "========================================\n";
  transcript += "        FIM DO TRANSCRIPT\n";
  transcript += "========================================\n";

  // ==========================================
  // CRIAR TXT
  // ==========================================

  const buffer = Buffer.from(
  "\uFEFF" + transcript,
  "utf-8"
);

  const attachment = new AttachmentBuilder(
    buffer,
    {
      name: `${ticketChannel.name}.txt`,
    }
  );

  // ==========================================
  // ENVIAR PARA LOG
  // ==========================================

  await (logChannel as TextChannel).send({
    content:
      `**Ticket encerrado**\n\n` +
      `**Ticket:** ${ticketChannel.name}\n` +
      `**Encerrado em:** <t:${Math.floor(
        Date.now() / 1000
      )}:F>\n` +
      `**Mensagens registradas:** ${allMessages.length}\n\n` +
      `**Transcript:**`,

    files: [attachment],
  });

  console.log(
    `Transcript gerado com ${allMessages.length} mensagens.`
  );
}
