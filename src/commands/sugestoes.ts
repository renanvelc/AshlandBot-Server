import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChatInputCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { suggestionStore } from "../data/suggestionStore.js";

const RESET_CONFIRMATION_TTL_MS = 5 * 60 * 1_000;
const resetCustomIdPattern =
  /^suggestion:admin-reset:(confirm|cancel):([a-f0-9]{32})$/;

interface PendingSuggestionReset {
  requesterId: string;
  guildId: string;
  expiresAt: number;
  timeout: NodeJS.Timeout | undefined;
}

const pendingSuggestionResets = new Map<string, PendingSuggestionReset>();

function isAdministrator(interaction: ChatInputCommandInteraction | ButtonInteraction): boolean {
  return interaction.inGuild()
    && interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) === true;
}

function createConfirmationButtons(token: string): ActionRowBuilder<ButtonBuilder> {
  const confirmButton = new ButtonBuilder()
    .setCustomId(`suggestion:admin-reset:confirm:${token}`)
    .setLabel("Confirmar reset")
    .setStyle(ButtonStyle.Danger);

  const cancelButton = new ButtonBuilder()
    .setCustomId(`suggestion:admin-reset:cancel:${token}`)
    .setLabel("Cancelar")
    .setStyle(ButtonStyle.Secondary);

  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    confirmButton,
    cancelButton,
  );
}

function consumePendingReset(token: string): PendingSuggestionReset | undefined {
  const pending = pendingSuggestionResets.get(token);

  if (!pending) {
    return undefined;
  }

  pendingSuggestionResets.delete(token);
  if (pending.timeout) {
    clearTimeout(pending.timeout);
  }
  return pending;
}

export const sugestoesCommand = {
  data: new SlashCommandBuilder()
    .setName("sugestoes")
    .setDescription("Administra o sistema de sugestões.")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((subcommand) => subcommand
      .setName("reset")
      .setDescription("Apaga todas as sugestões e reinicia a numeração.")),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guildId || !isAdministrator(interaction)) {
      await interaction.reply({
        content: "❌ Apenas administradores podem resetar o sistema de sugestões.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (interaction.options.getSubcommand() !== "reset") {
      await interaction.reply({
        content: "❌ Subcomando de sugestões inválido.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const token = randomUUID().replaceAll("-", "");
    const expiresAt = Date.now() + RESET_CONFIRMATION_TTL_MS;
    const pending: PendingSuggestionReset = {
      requesterId: interaction.user.id,
      guildId: interaction.guildId,
      expiresAt,
      timeout: undefined,
    };
    const timeout = setTimeout(() => {
      if (pendingSuggestionResets.get(token) !== pending) {
        return;
      }

      pendingSuggestionResets.delete(token);
      void interaction.editReply({
        content: "Confirmação expirada. Nenhum dado foi alterado.",
        components: [],
      }).catch((error: unknown) => {
        console.error(
          `[Sugestões] usuário=${interaction.user.id} etapa=expirar-reset:`,
          error,
        );
      });
    }, RESET_CONFIRMATION_TTL_MS);
    timeout.unref();

    pending.timeout = timeout;
    pendingSuggestionResets.set(token, pending);

    try {
      await interaction.reply({
        content:
          "Tem certeza de que deseja resetar todas as sugestões?\n\n" +
          "Isso apagará todas as sugestões e votos armazenados e fará a contagem " +
          "voltar para #1. Esta ação não pode ser desfeita.",
        components: [createConfirmationButtons(token)],
        flags: MessageFlags.Ephemeral,
      });
    } catch (error) {
      consumePendingReset(token);
      throw error;
    }
  },
};

export function isSuggestionResetCustomId(customId: string): boolean {
  return resetCustomIdPattern.test(customId);
}

export async function handleSuggestionResetButton(
  interaction: ButtonInteraction,
): Promise<void> {
  const match = resetCustomIdPattern.exec(interaction.customId);

  if (!match) {
    return;
  }

  const [, action, token] = match;
  const pending = pendingSuggestionResets.get(token);

  if (!pending || pending.expiresAt <= Date.now()) {
    if (pending) {
      consumePendingReset(token);
    }

    await interaction.reply({
      content: "Esta confirmação expirou ou já foi utilizada.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (
    interaction.user.id !== pending.requesterId
    || interaction.guildId !== pending.guildId
    || !isAdministrator(interaction)
  ) {
    await interaction.reply({
      content: "❌ Você não possui permissão para confirmar este reset.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  consumePendingReset(token);

  if (action === "cancel") {
    await interaction.update({
      content: "Reset cancelado. Nenhum dado foi alterado.",
      components: [],
    });
    return;
  }

  try {
    const result = suggestionStore.resetAll();

    console.info(
      `[Sugestões] reset por usuário=${interaction.user.id}: ` +
      `sugestões=${result.suggestionsDeleted}, votos=${result.votesDeleted}.`,
    );

    await interaction.update({
      content: "✓ Sistema de sugestões resetado. A próxima sugestão será #1.",
      components: [],
    });
  } catch (error) {
    console.error(
      `[Sugestões] usuário=${interaction.user.id} etapa=reset-sqlite:`,
      error,
    );

    await interaction.update({
      content: "❌ Não foi possível resetar o sistema de sugestões. Nenhum reset parcial foi aplicado.",
      components: [],
    });
  }
}
