import { APIEmbedField, EmbedBuilder } from "discord.js";

export const EMBED_FIELD_VALUE_LIMIT = 1024;

export function truncateEmbedText(
  value: string,
  limit = EMBED_FIELD_VALUE_LIMIT
): string {
  if (value.length <= limit) {
    return value;
  }

  return `${value.slice(0, limit - 1)}…`;
}

function splitText(value: string, limit: number): string[] {
  const chunks: string[] = [];
  let remaining = value;

  while (remaining.length > limit) {
    const breakAt = Math.max(
      remaining.lastIndexOf("\n", limit),
      remaining.lastIndexOf(" ", limit)
    );
    const end = breakAt > 0 ? breakAt : limit;

    chunks.push(remaining.slice(0, end));
    remaining = remaining.slice(end).trimStart();
  }

  chunks.push(remaining || "[Não informado]");
  return chunks;
}

/** Divides long field values so Discord's 1,024-character field limit is respected. */
export function splitLongEmbedFields(embed: EmbedBuilder): EmbedBuilder {
  const fields = embed.data.fields ?? [];
  const expandedFields: APIEmbedField[] = [];

  for (const field of fields) {
    const chunks = splitText(field.value || "[Não informado]", EMBED_FIELD_VALUE_LIMIT);

    chunks.forEach((value, index) => {
      expandedFields.push({
        name: index === 0 ? field.name : `${field.name} (continuação ${index + 1})`,
        value,
        inline: field.inline,
      });
    });
  }

  embed.setFields(expandedFields);
  return embed;
}
