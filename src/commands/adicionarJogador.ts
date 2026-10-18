import { ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import {
  addPlayerToRegisteredService,
  ephemeralCommandResponder,
  ParticipantAdditionDependencies,
} from "../services/serviceParticipantAddition.js";

type AddPlayerDependencies = ParticipantAdditionDependencies;

export const adicionarJogadorCommand = {
  data: new SlashCommandBuilder()
    .setName("adicionar-player")
    .setDescription("Adiciona um jogador ao atendimento atual.")
    .addUserOption((option) =>
      option
        .setName("membro")
        .setDescription("Jogador que receberá acesso ao atendimento")
        .setRequired(true),
    ),

  async execute(
    interaction: ChatInputCommandInteraction,
    dependencies: AddPlayerDependencies = {},
  ): Promise<void> {
    const selectedUser = interaction.options.getUser("membro", true);
    await addPlayerToRegisteredService(
      interaction,
      selectedUser,
      ephemeralCommandResponder(interaction),
      dependencies,
    );
  },
};
