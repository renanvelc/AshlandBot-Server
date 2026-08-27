import {
  EmbedBuilder,
  TextChannel,
  User,
  Message,
} from "discord.js";

import { sendAllowlistReview } from "./allowlistReview.js";
import { allowlistStore } from "../data/allowlistStore.js";


type QuizQuestion = {
  question: string;
  timeLimit: number;
};
const activeQuestionnaires = new Set<string>();

// ==========================================
// QUESTIONS — REGRAS
// ==========================================

const ruleQuestions: QuizQuestion[] = [
  {
    question: "Cite 3 exemplos de RDM.",
    timeLimit: 3 * 60,
  },
  {
    question: "Cite 3 exemplos de VDM.",
    timeLimit: 3 * 60,
  },
  {
    question: "Cite 3 exemplos de Trash RP.",
    timeLimit: 3 * 60,
  },
  {
    question: "Cite 3 exemplos de Power Gaming.",
    timeLimit: 3 * 60,
  },
  {
    question: "Cite 3 exemplos de Metagaming.",
    timeLimit: 3 * 60,
  },
  {
    question: "Cite 3 exemplos de Flaming.",
    timeLimit: 3 * 60,
  },
];

// ==========================================
// QUESTIONS — LORE
// ==========================================

const loreQuestions: QuizQuestion[] = [
  {
    question:
      "Em qual ano aconteceu o desaparecimento de Daniela Brooks e quantos estudantes entraram na floresta naquela ocasião?",
    timeLimit: 3 * 60,
  },
  {
    question:
      "O que aconteceu com Daniela Brooks após a expedição de 1989?",
    timeLimit: 5 * 60,
  },
  {
    question:
      "Qual é a recomendação conhecida entre os moradores de Ashland quando a floresta fica silenciosa demais?",
    timeLimit: 5 * 60,
  },
  {
    question:
      "Qual foi a conclusão que a polícia teve após encontrar Ethan?",
    timeLimit: 5 * 60,
  },
  {
    question:
      "Durante quanto tempo Ethan Walker ficou desaparecido antes de ser encontrado?",
    timeLimit: 3 * 60,
  },
  {
    question:
      "O que aconteceu com Ethan 3 semanas após ser encontrado?",
    timeLimit: 5 * 60,
  },
];

// ==========================================
// FINAL QUESTION
// ==========================================

const finalQuestion: QuizQuestion = {
  question:
    "Por qual motivo sua allowlist deveria ser aceita?",
  timeLimit: 5 * 60,
};

// ==========================================
// SORTEAR PERGUNTAS
// ==========================================

function getRandomQuestions(
  questions: QuizQuestion[],
  amount: number
): QuizQuestion[] {

  const shuffled = [...questions];

  for (let i = shuffled.length - 1; i > 0; i--) {

    const randomIndex =
      Math.floor(Math.random() * (i + 1));

    [shuffled[i], shuffled[randomIndex]] =
      [shuffled[randomIndex], shuffled[i]];
  }

  return shuffled.slice(0, amount);
}

// ==========================================
// QUESTIONÁRIO
// ==========================================

export async function startAllowlistQuestionnaire(
  channel: TextChannel,
  user: User
) {

  if (activeQuestionnaires.has(channel.id)) {
    return;
  }

  activeQuestionnaires.add(channel.id);

  try {

  console.log(
    `📝 Questionário iniciado para ${user.tag}`
  );

  // ========================================
  // RECUPERAR DADOS DA ALLOWLIST
  // ========================================

  const allowlist = allowlistStore.get(channel.id);

  if (!allowlist) {
    // ...
    return;
  }

  // ========================================
// SORTEAR PERGUNTAS
// ========================================

const selectedRuleQuestions =
  getRandomQuestions(ruleQuestions, 3);

const selectedLoreQuestions =
  getRandomQuestions(loreQuestions, 3);

const selectedQuestions: QuizQuestion[] = [
  ...selectedRuleQuestions,
  ...selectedLoreQuestions,
  finalQuestion,
];

const questions = allowlistStore.beginOrResumeQuiz(channel.id, selectedQuestions);

if (!questions) {
  return;
}

console.log(
  `🎲 Questionário sorteado com ${questions.length} perguntas.`
);

// ========================================
// ARMAZENAR RESPOSTAS
// ========================================

// ========================================
// PERGUNTAS
// ========================================

for (let i = 0; i < questions.length; i++) {

    const question = questions[i];

    if (question.answer !== null) {
      continue;
    }

    const minutes = Math.floor(
      question.timeLimit / 60
    );

    // ======================================
    // CRIAR EMBED DA PERGUNTA
    // ======================================

    const questionEmbed =
      new EmbedBuilder()
        .setTitle(
          `❓ Pergunta ${i + 1}/${questions.length}`
        )
        .setDescription(
          `## ${question.question}`
        )
        .addFields({
          name: "⏱️ Tempo disponível",
          value:
            `Você tem **${minutes} minutos** para responder.`,
          inline: false,
        })
        .setFooter({
          text:
            "Responda diretamente neste canal.",
        })
        .setTimestamp()
        .setColor(0x5865F2);

    // ======================================
    // ENVIAR PERGUNTA
    // ======================================

    const currentApplication = allowlistStore.get(channel.id);

    if (
      currentApplication?.currentQuestionOrder === question.order &&
      currentApplication.currentQuestionMessageId
    ) {
      await channel.messages.delete(currentApplication.currentQuestionMessageId).catch(() => {});
    }

    const questionMessage =
      await channel.send({
        embeds: [questionEmbed],
      });

    allowlistStore.markQuestionSent(channel.id, question.order, questionMessage.id);

    console.log(
      `❓ Pergunta ${i + 1}/${questions.length}: ${question.question}`
    );

    // ======================================
    // AGUARDAR RESPOSTA
    // ======================================

    try {

      const collected =
        await channel.awaitMessages({

          filter: (message: Message) => {

            return (
              message.author.id === user.id &&
              !message.author.bot
            );

          },

          max: 1,

          time:
            question.timeLimit * 1000,

          errors: ["time"],
        });

      const answerMessage =
        collected.first();

      // ====================================
      // VERIFICAR RESPOSTA
      // ====================================

      if (!answerMessage) {

        allowlistStore.saveAnswer(channel.id, question.order, "[Sem resposta]");

        await questionMessage
          .delete()
          .catch(() => {});

        continue;
      }

// ====================================
// SALVAR RESPOSTA ANTES DE APAGAR
// ====================================

const answer = answerMessage.content.trim();

allowlistStore.saveAnswer(channel.id, question.order, answer);

console.log(
  `📝 Resposta ${i + 1} salva para o transcript.`
);

// ====================================
// APAGAR PERGUNTA E RESPOSTA
// ====================================

try {
  await Promise.all([
    questionMessage.delete(),
    answerMessage.delete(),
  ]);

  console.log(
    `🗑️ Pergunta ${i + 1} e resposta apagadas com sucesso.`
  );

} catch (error) {

  console.error(
    `❌ Erro ao apagar pergunta/resposta ${i + 1}:`,
    error
  );
}
// ====================================
// CONFIRMAÇÃO
// ====================================

const confirmationEmbed =
  new EmbedBuilder()
    .setTitle("✅ Resposta registrada")
    .setDescription(
      "Sua resposta foi registrada com sucesso.\n\n" +
      "Aguarde a próxima pergunta..."
    )
    .setColor(0x8B0000);

const confirmationMessage =
  await channel.send({
    embeds: [confirmationEmbed],
  });

// ====================================
// PEQUENO INTERVALO
// ====================================

await new Promise(resolve =>
  setTimeout(resolve, 1000)
);

// ====================================
// APAGAR CONFIRMAÇÃO
// ====================================

await confirmationMessage
  .delete()
  .catch(() => {});

    } catch {

      // ====================================
      // TEMPO ESGOTADO
      // ====================================

      allowlistStore.saveAnswer(channel.id, question.order, "[Tempo esgotado — sem resposta]");

      // ====================================
      // APAGAR PERGUNTA
      // ====================================

      await questionMessage
        .delete()
        .catch(() => {});

      // ====================================
      // AVISO DE TEMPO
      // ====================================

      const timeoutEmbed =
        new EmbedBuilder()
          .setTitle("⏰ Tempo esgotado")
          .setDescription(
            "Você não respondeu à pergunta dentro do tempo determinado.\n\n" +
            "O questionário seguirá automaticamente para a próxima pergunta."
          )
          .setColor(0xFEE75C);

      const timeoutMessage =
        await channel.send({
          embeds: [timeoutEmbed],
        });

      console.log(
        `⏰ Tempo esgotado na pergunta ${i + 1}.`
      );

      // ====================================
      // APAGAR AVISO
      // ====================================

      await new Promise(resolve =>
        setTimeout(resolve, 2000)
      );

      await timeoutMessage
        .delete()
        .catch(() => {});
    }
  }

  // ========================================
  // QUESTIONÁRIO FINALIZADO
  // ========================================

  const finishedEmbed =
    new EmbedBuilder()
      .setTitle("✅ Questionário finalizado")
      .setDescription(
        "Todas as perguntas foram concluídas.\n\n" +
        "⏳ **Aguarde a análise da equipe responsável.**\n\n" +
        "Suas respostas foram encaminhadas para a Staff."
      )
      .setColor(0x57F287)
      .setTimestamp();

  await channel.send({
    embeds: [finishedEmbed],
  });

  console.log(
    `✅ Questionário finalizado para ${user.tag}`
  );

  // ========================================
  // CANAL DA STAFF
  // ========================================

  const staffChannelId =
    process.env.ALLOWLIST_REVIEW_CHANNEL_ID;

  if (!staffChannelId) {

    console.error(
      "❌ ALLOWLIST_REVIEW_CHANNEL_ID não configurado no .env"
    );

    await channel.send({
      embeds: [
        new EmbedBuilder()
          .setTitle("⚠️ Erro de configuração")
          .setDescription(
            "O questionário foi concluído, porém o canal de análise da Staff não está configurado."
          )
          .setColor(0xFEE75C),
      ],
    });

    return;
  }

  // ========================================
  // BUSCAR CANAL DA STAFF
  // ========================================

  const staffChannel =
    await channel.guild.channels.fetch(
      staffChannelId
    );

  if (!staffChannel) {

    console.error(
      `❌ Canal da Staff não encontrado: ${staffChannelId}`
    );

    return;
  }

  if (!(staffChannel instanceof TextChannel)) {

    console.error(
      "❌ O canal configurado para análise não é um canal de texto."
    );

    return;
  }

  // ========================================
  // ENVIAR PARA STAFF
  // ========================================

  const reviewMessage = await sendAllowlistReview(
    staffChannel,
    {
      user,
      ticketChannelId: channel.id,
      characterName: allowlist.characterName,
      characterAge: allowlist.characterAge,
      characterHistory: allowlist.characterHistory,
      answers: allowlistStore.getAnswers(channel.id),
    }
  );

  allowlistStore.markUnderReview(channel.id, staffChannel.id, reviewMessage.id);
  } finally {
    activeQuestionnaires.delete(channel.id);
  }

  console.log(
    `Allowlist de ${user.tag} enviada para análise da Staff.`
  );
}
