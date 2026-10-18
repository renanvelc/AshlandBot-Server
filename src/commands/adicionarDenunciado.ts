import { ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import {
  addDenunciadoToRegisteredService,
  DENUNCIA_PARTICIPANT_MANAGER_ROLE_IDS,
  ephemeralCommandResponder,
  ParticipantAdditionDependencies,
  canAddDenunciado,
} from "../services/serviceParticipantAddition.js";

export { DENUNCIA_PARTICIPANT_MANAGER_ROLE_IDS, canAddDenunciado };

type AddDenunciadoDependencies = ParticipantAdditionDependencies;

export const adicionarDenunciadoCommand = {
  data: new SlashCommandBuilder()
    .setName("adicionar-denunciado")
    .setDescription("Adiciona um membro ao ticket de denúncia atual.")
    .addUserOption((option) =>
      option
        .setName("membro")
        .setDescription("Membro que será adicionado ao ticket de denúncia")
        .setRequired(true),
    ),

  async execute(
    interaction: ChatInputCommandInteraction,
    dependencies: AddDenunciadoDependencies = {},
  ): Promise<void> {
    const selectedUser = interaction.options.getUser("membro", true);
    await addDenunciadoToRegisteredService(
      interaction,
      selectedUser,
      ephemeralCommandResponder(interaction),
      dependencies,
    );
  },
};
