import {
  AttachmentBuilder,
  TextChannel,
  User,
} from "discord.js";
import {
  allowlistReviewHasLongDetails,
  buildAllowlistReviewMessage,
  formatAllowlistAnswers,
} from "../utils/allowlistReviewView.js";

// ==========================================
// TIPOS
// ==========================================

export interface AllowlistReviewData {
  user: User;

  // ID do ticket onde a allowlist foi feita
  ticketChannelId: string;

  characterName: string;
  characterAge: string;
  characterHistory: string;

  answers: {
    question: string;
    answer: string;
  }[];
}

// ==========================================
// ENVIAR PAINEL DE ANÁLISE
// ==========================================

export async function sendAllowlistReview(
  channel: TextChannel,
  data: AllowlistReviewData
) {
  // ========================================
  // MONTAR RESPOSTAS
  // ========================================

  const answersText = formatAllowlistAnswers(data.answers);
  const hasLongDetails = allowlistReviewHasLongDetails(data);
  const detailsFile = hasLongDetails
    ? new AttachmentBuilder(
        Buffer.from(
          `HISTÓRIA DO PERSONAGEM\n\n${data.characterHistory}\n\n` +
            `RESPOSTAS DO QUESTIONÁRIO\n\n${answersText}`,
          "utf-8"
        ),
        { name: `allowlist-${data.user.id}-detalhes.txt` }
      )
    : undefined;

  // ========================================
  // ENVIAR PAINEL
  // ========================================

  return await channel.send({
    ...buildAllowlistReviewMessage({
      userId: data.user.id,
      ticketChannelId: data.ticketChannelId,
      characterName: data.characterName,
      characterAge: data.characterAge,
      characterHistory: data.characterHistory,
      answers: data.answers,
      status: "awaiting_review",
    }),
    files: detailsFile ? [detailsFile] : [],
  });

  console.log(
    `Painel de análise enviado para ${data.user.tag}`
  );
}
