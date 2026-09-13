import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  MessageFlags,
  ModalSubmitInteraction,
} from "discord.js";
import { createTicket } from "./ticketHandler.js";

const DENUNCIA_CONFIRMATION_TTL_MS = 10 * 60 * 1_000;
const denunciaConfirmationPattern =
  /^denuncia_confirmation:(confirm|cancel):([a-f0-9]{32})$/;

export interface PendingDenunciaData {
  involved: string;
  occurredAt: string;
  description: string;
}

interface PendingDenunciaConfirmation {
  userId: string;
  guildId: string;
  data: PendingDenunciaData;
  expiresAt: number;
  timeout: NodeJS.Timeout | undefined;
}

const pendingDenunciaConfirmations = new Map<
  string,
  PendingDenunciaConfirmation
>();

function consumePendingDenuncia(
  nonce: string,
): PendingDenunciaConfirmation | undefined {
  const pending = pendingDenunciaConfirmations.get(nonce);

  if (!pending) {
    return undefined;
  }

  pendingDenunciaConfirmations.delete(nonce);
  if (pending.timeout) {
    clearTimeout(pending.timeout);
  }

  return pending;
}

function buildConfirmationButtons(
  nonce: string,
): ActionRowBuilder<ButtonBuilder> {
  const confirmButton = new ButtonBuilder()
    .setCustomId(`denuncia_confirmation:confirm:${nonce}`)
    .setLabel("Confirmar denúncia")
    .setEmoji("✅")
    .setStyle(ButtonStyle.Success);

  const cancelButton = new ButtonBuilder()
    .setCustomId(`denuncia_confirmation:cancel:${nonce}`)
    .setLabel("Cancelar")
    .setEmoji("❌")
    .setStyle(ButtonStyle.Secondary);

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    confirmButton,
    cancelButton,
  );
}

export async function requestDenunciaConfirmation(
  interaction: ModalSubmitInteraction,
  data: PendingDenunciaData,
): Promise<void> {
  if (!interaction.guildId) {
    await interaction.reply({
      content: "❌ Esta ação só pode ser utilizada dentro do servidor.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const nonce = randomUUID().replaceAll("-", "");
  const pending: PendingDenunciaConfirmation = {
    userId: interaction.user.id,
    guildId: interaction.guildId,
    data,
    expiresAt: Date.now() + DENUNCIA_CONFIRMATION_TTL_MS,
    timeout: undefined,
  };

  const timeout = setTimeout(() => {
    if (pendingDenunciaConfirmations.get(nonce) !== pending) {
      return;
    }

    pendingDenunciaConfirmations.delete(nonce);
    void interaction.editReply({
      content:
        "⏱️ A confirmação da denúncia expirou. Abra a denúncia novamente para continuar.",
      components: [],
    }).catch((error: unknown) => {
      console.error(
        `[Denúncia] nonce=${nonce} etapa=informar-expiracao:`,
        error,
      );
    });
  }, DENUNCIA_CONFIRMATION_TTL_MS);
  timeout.unref();

  pending.timeout = timeout;
  pendingDenunciaConfirmations.set(nonce, pending);

  try {
    await interaction.reply({
      content:
        "Para que sua denúncia seja analisada, é obrigatório apresentar provas do ocorrido, como prints, vídeos ou outras evidências válidas que comprovem a situação relatada. Denúncias sem provas suficientes poderão ser encerradas sem aplicação de punição.\n\n" +
        "⏱️ PRAZO DE ANÁLISE\n\n" +
        "Após o envio da denúncia, a equipe terá o prazo de até 48 horas para realizar a análise e apresentar uma conclusão. Pedimos que aguarde o prazo de análise e evite abrir denúncias duplicadas ou cobrar a equipe durante esse período.\n\n" +
        "IMPORTANTE: denúncias falsas, forjadas ou realizadas de má-fé também poderão resultar em punição ao denunciante. Ao prosseguir, você declara estar ciente dessas condições.",
      components: [buildConfirmationButtons(nonce)],
      flags: MessageFlags.Ephemeral,
    });
  } catch (error) {
    consumePendingDenuncia(nonce);
    throw error;
  }
}

export function isDenunciaConfirmationCustomId(customId: string): boolean {
  return denunciaConfirmationPattern.test(customId);
}

export async function handleDenunciaConfirmationButton(
  interaction: ButtonInteraction,
  createDenunciaTicket: typeof createTicket = createTicket,
): Promise<void> {
  const match = denunciaConfirmationPattern.exec(interaction.customId);
  if (!match) {
    return;
  }

  const [, action, nonce] = match;
  const pending = pendingDenunciaConfirmations.get(nonce);

  if (!pending || pending.expiresAt <= Date.now()) {
    if (pending) {
      consumePendingDenuncia(nonce);
    }

    await interaction.reply({
      content:
        "⏱️ Esta confirmação expirou ou já foi utilizada. Abra a denúncia novamente para continuar.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (
    interaction.user.id !== pending.userId ||
    interaction.guildId !== pending.guildId
  ) {
    await interaction.reply({
      content: "❌ Esta confirmação pertence a outro usuário.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const consumed = consumePendingDenuncia(nonce);
  if (!consumed) {
    await interaction.reply({
      content:
        "⏱️ Esta confirmação expirou ou já foi utilizada. Abra a denúncia novamente para continuar.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (action === "cancel") {
    await interaction.update({
      content: "❌ Denúncia cancelada. Nenhum ticket foi criado.",
      components: [],
    });
    return;
  }

  await interaction.deferUpdate();

  await interaction.editReply({
    content: "⏳ Criando o ticket de denúncia...",
    components: [],
  }).catch((error: unknown) => {
    console.error(
      `[Denúncia] nonce=${nonce} etapa=atualizar-confirmacao:`,
      error,
    );
  });

  try {
    const reportId = randomUUID();

    await createDenunciaTicket(
      interaction,
      "denuncia",
      {
        reason: consumed.data.involved,
        date: consumed.data.occurredAt,
        description: consumed.data.description,
      },
      { skipInitialDefer: true, denunciaReportId: reportId },
    );
  } catch (error) {
    console.error(
      `[Denúncia] nonce=${nonce} etapa=criar-ticket-confirmado:`,
      error,
    );

    await interaction.editReply({
      content:
        "❌ Não foi possível criar o ticket de denúncia. Abra uma nova denúncia e tente novamente.",
      components: [],
    }).catch(() => undefined);
  }
}
