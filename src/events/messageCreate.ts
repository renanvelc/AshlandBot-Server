import type { Message } from "discord.js";
import { handleDenunciaEvidenceMessage } from "../handlers/denunciaEvidenceHandler.js";
import { handleSuggestionMessage } from "../handlers/suggestionHandler.js";

export async function handleMessageCreate(message: Message): Promise<void> {
  try {
    if (!message.inGuild()) {
      return;
    }

    if (message.author.bot || message.webhookId || message.system) {
      return;
    }

    if (message.guildId !== process.env.GUILD_ID) {
      return;
    }

    if (await handleDenunciaEvidenceMessage(message)) {
      return;
    }

    if (message.channelId !== process.env.SUGGESTION_CHANNEL_ID) {
      return;
    }

    if (message.channel.isThread() || message.content.trim().length === 0) {
      return;
    }

    await handleSuggestionMessage(message);
  } catch (error) {
    console.error(
      `[Sugestões] source=${message.id} etapa=messageCreate erro não tratado:`,
      error,
    );
  }
}
