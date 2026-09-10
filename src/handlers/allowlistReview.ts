import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  AttachmentBuilder,
  TextChannel,
  User,
} from "discord.js";
import { splitLongEmbedFields, truncateEmbedText } from "../utils/discordEmbed.js";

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
  // BOTÃO APROVAR
  // ========================================

  const approveButton = new ButtonBuilder()
    .setCustomId(
      `allowlist_approve_${data.user.id}_${data.ticketChannelId}`
    )
    .setLabel("Aprovar Allowlist")
    .setEmoji("✅")
    .setStyle(ButtonStyle.Success);

  // ========================================
  // BOTÃO RECUSAR
  // ========================================

  const rejectButton = new ButtonBuilder()
    .setCustomId(
      `allowlist_reject_${data.user.id}_${data.ticketChannelId}`
    )
    .setLabel("Recusar Allowlist")
    .setEmoji("❌")
    .setStyle(ButtonStyle.Danger);

  // ========================================
  // LINHA DOS BOTÕES
  // ========================================

  const row =
    new ActionRowBuilder<ButtonBuilder>()
      .addComponents(
        approveButton,
        rejectButton
      );

  // ========================================
  // MONTAR RESPOSTAS
  // ========================================

  let answersText = "";

  for (let i = 0; i < data.answers.length; i++) {

    const answer = data.answers[i];

    answersText +=
      `**${i + 1}. ${answer.question}**\n` +
      `${answer.answer || "[Sem resposta]"}\n\n`;
  }

  const hasLongDetails =
    data.characterHistory.length > 1024 || answersText.length > 1024;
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
  // EMBED DO PAINEL
  // ========================================

  const reviewEmbed =
    new EmbedBuilder()
      .setTitle("Allowlist — Aguardando análise")
      .setDescription(
        `A candidatura de ${data.user} está aguardando análise da Staff.`
      )

      // ------------------------------------
      // CANDIDATO
      // ------------------------------------

      .addFields({
        name: "Candidato",
        value:
          `${data.user}\n` +
          `ID: \`${data.user.id}\``,
        inline: false,
      })

      // ------------------------------------
      // DADOS DO PERSONAGEM
      // ------------------------------------

      .addFields({
        name: "Nome do personagem",
        value: data.characterName || "[Não informado]",
        inline: true,
      })

      .addFields({
        name: "Idade do personagem",
        value: data.characterAge || "[Não informado]",
        inline: true,
      })

      .addFields({
        name: "História do personagem",
        value:
          hasLongDetails
            ? `${truncateEmbedText(data.characterHistory || "[Não informada]", 990)}\n\nConteúdo integral no anexo.`
            : data.characterHistory || "[Não informada]",
        inline: false,
      })

      // ------------------------------------
      // RESPOSTAS
      // ------------------------------------

      .addFields({
        name: "Respostas do questionário",
        value:
          hasLongDetails
            ? `${truncateEmbedText(answersText || "[Nenhuma resposta registrada]", 990)}\n\nConteúdo integral no anexo.`
            : answersText || "[Nenhuma resposta registrada]",
        inline: false,
      })

      // ------------------------------------
      // STATUS
      // ------------------------------------

      .addFields({
        name: "🟡 Status",
        value:
          "Aguardando análise da Staff",
        inline: false,
      })

      // ------------------------------------
      // RODAPÉ
      // ------------------------------------

      .setColor(0xFEE75C)
      .setFooter({
        text:
          "Ashland Roleplay • Todos os direitos reservados",
      })
      .setTimestamp();

  // ========================================
  // ENVIAR PAINEL
  // ========================================

  return await channel.send({
    embeds: [splitLongEmbedFields(reviewEmbed)],
    components: [row],
    files: detailsFile ? [detailsFile] : [],
  });

  console.log(
    `Painel de análise enviado para ${data.user.tag}`
  );
}
