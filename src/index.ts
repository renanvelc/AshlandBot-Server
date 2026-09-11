import "dotenv/config";

import {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  Events,
} from "discord.js";

import { setupTicketCommand } from "./commands/setupTicket.js";
import { setupAllowlistCommand } from "./commands/setupAllowlist.js";
import { pingCommand } from "./commands/ping.js";
import { handleInteraction } from "./events/interactionCreate.js";
import { resumeAllowlistQuestionnaires } from "./handlers/allowlistResume.js";
import { rankingCommand } from "./commands/ranking.js";
import { rankingResetCommand } from "./commands/rankingReset.js";
import { startRotatingPresence } from "./utils/botPresence.js";
import { setupRulesCommand } from "./commands/setupRules.js";
import { sendTicketCommand } from "./commands/sendTicket.js";
import { propostaCommand } from "./commands/proposta.js";
import { handleMessageCreate } from "./events/messageCreate.js";
import { sugestoesCommand } from "./commands/sugestoes.js";

// ==========================================
// CONFIGURAÇÕES
// ==========================================

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.CLIENT_ID;
const guildId = process.env.GUILD_ID;
const suggestionChannelId = process.env.SUGGESTION_CHANNEL_ID;
const enablePresence = process.env.ENABLE_PRESENCE?.toLowerCase() === "true";

// ==========================================
// VALIDAÇÃO DO .ENV
// ==========================================

if (!token) {
  throw new Error(
    "❌ DISCORD_TOKEN não foi encontrado no arquivo .env"
  );
}

if (!clientId) {
  throw new Error(
    "❌ CLIENT_ID não foi encontrado no arquivo .env"
  );
}

if (!guildId) {
  throw new Error(
    "❌ GUILD_ID não foi encontrado no arquivo .env"
  );
}

if (!suggestionChannelId) {
  throw new Error(
    "❌ SUGGESTION_CHANNEL_ID não foi encontrado no arquivo .env"
  );
}

const validClientId: string = clientId;
const validGuildId: string = guildId;

// ==========================================
// CLIENT
// ==========================================

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// ==========================================
// REST
// ==========================================

const rest = new REST({
  version: "10",
}).setToken(token);

// ==========================================
// REGISTRAR SLASH COMMANDS
// ==========================================

async function registerCommands() {
  const commands = [
    pingCommand.data.toJSON(),
    setupTicketCommand.data.toJSON(),
    setupAllowlistCommand.data.toJSON(),
    rankingCommand.data.toJSON(),
    rankingResetCommand.data.toJSON(),
    setupRulesCommand.data.toJSON(),
    sendTicketCommand.data.toJSON(),
    propostaCommand.data.toJSON(),
    sugestoesCommand.data.toJSON(),
  ];

  console.log("🧹 Limpando comandos antigos...");

  await rest.put(
    Routes.applicationCommands(validClientId),
    {
      body: [],
    }
  );

  console.log("✅ Comandos globais antigos removidos!");

  await rest.put(
    Routes.applicationGuildCommands(
      validClientId,
      validGuildId
    ),
    {
      body: [],
    }
  );

  console.log("✅ Comandos antigos removidos!");

  console.log("📋 Registrando comandos atuais:");

  for (const command of commands) {
    console.log(`➡️ /${command.name}`);
  }

  await rest.put(
    Routes.applicationGuildCommands(
      validClientId,
      validGuildId
    ),
    {
      body: commands,
    }
  );

  console.log("✅ Comandos registrados com sucesso!");
}
// ==========================================
// INTERAÇÕES
// ==========================================

client.on(
  Events.InteractionCreate,
  handleInteraction
);

client.on(
  Events.MessageCreate,
  handleMessageCreate
);

// ==========================================
// BOT ONLINE
// ==========================================

client.once(
  Events.ClientReady,
  async (bot) => {

    console.log(
      `✅ ${bot.user.tag} está online!`
    );

    if (enablePresence) {
      startRotatingPresence(client);
    }

    try {

      await resumeAllowlistQuestionnaires(client);

      await registerCommands();

    } catch (error) {

      console.error(
        "❌ Erro ao registrar comandos:",
        error
      );

    }
  }
);

// ==========================================
// LOGIN
// ==========================================

client.login(token);
