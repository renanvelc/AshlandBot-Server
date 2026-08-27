import { Client, TextChannel } from "discord.js";
import { allowlistStore } from "../data/allowlistStore.js";
import { startAllowlistQuestionnaire } from "./allowlistQuiz.js";

export async function resumeAllowlistQuestionnaires(client: Client) {
  const applications = allowlistStore.getByStatus("quiz_running");

  for (const application of applications) {
    try {
      const guild = await client.guilds.fetch(application.guildId);
      const channel = await guild.channels.fetch(application.ticketChannelId);

      if (!(channel instanceof TextChannel)) {
        continue;
      }

      const member = await guild.members.fetch(application.userId);
      void startAllowlistQuestionnaire(channel, member.user).catch((error) => {
        console.error(`Erro ao retomar a allowlist ${application.ticketChannelId}:`, error);
      });
    } catch (error) {
      console.error(`Não foi possível retomar a allowlist ${application.ticketChannelId}:`, error);
    }
  }
}
