import "dotenv/config";
import type { Server } from "node:http";

import {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  Events,
  Partials,
} from "discord.js";

import { setupTicketCommand } from "./commands/setupTicket.js";
import { setupAllowlistCommand } from "./commands/setupAllowlist.js";
import { pingCommand } from "./commands/ping.js";
import { handleInteraction } from "./events/interactionCreate.js";
import { resumeAllowlistQuestionnaires } from "./handlers/allowlistResume.js";
import { rankingCommand } from "./commands/ranking.js";
import { rankingResetCommand } from "./commands/rankingReset.js";
import {
  startRotatingPresence,
  stopRotatingPresence,
} from "./utils/botPresence.js";
import { setupRulesCommand } from "./commands/setupRules.js";
import { sendTicketCommand } from "./commands/sendTicket.js";
import { sendAllowlistCommand } from "./commands/sendAllowlist.js";
import { sendPropostaCommand } from "./commands/sendProposta.js";
import { setupPropostaCommand } from "./commands/setupProposta.js";
import { handleMessageCreate } from "./events/messageCreate.js";
import { handleGuildMemberAdd } from "./events/guildMemberAdd.js";
import { handleGuildMemberRemove } from "./events/guildMemberRemove.js";
import { sugestoesCommand } from "./commands/sugestoes.js";
import { adicionarDenunciadoCommand } from "./commands/adicionarDenunciado.js";
import { adicionarJogadorCommand } from "./commands/adicionarJogador.js";
import { startDenunciasStatusServer } from "./services/denunciasStatusBridgeServer.js";
import { denunciaEvidenceSyncWorker } from "./services/denunciaEvidenceSyncWorker.js";
import {
  evidenceMaxFileBytesFromEnv,
  startDenunciaEvidenceSourceServer,
  stopDenunciaEvidenceSourceServer,
} from "./services/denunciaEvidenceSourceServer.js";
import { hydrateGuildMemberCache } from "./services/guildMemberCacheHydration.js";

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
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.GuildMember],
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
    sendAllowlistCommand.data.toJSON(),
    sendPropostaCommand.data.toJSON(),
    setupPropostaCommand.data.toJSON(),
    sugestoesCommand.data.toJSON(),
    adicionarDenunciadoCommand.data.toJSON(),
    adicionarJogadorCommand.data.toJSON(),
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

client.on(
  Events.GuildMemberAdd,
  handleGuildMemberAdd,
);

client.on(
  Events.GuildMemberRemove,
  handleGuildMemberRemove,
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

    await hydrateGuildMemberCache(bot, validGuildId);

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

denunciaEvidenceSyncWorker.start();

let shuttingDown = false;
let statusServer: Server | undefined;
let evidenceSourceServer: Server | undefined;

void startDenunciasStatusServer(client, {
  host: process.env.DENUNCIAS_STATUS_BRIDGE_HOST,
  port: process.env.DENUNCIAS_STATUS_BRIDGE_PORT,
  guildId: validGuildId,
  secret: process.env.DENUNCIAS_BRIDGE_SECRET,
}).then((server) => {
  if (shuttingDown && server) {
    server.closeAllConnections();
    server.close();
    return;
  }
  statusServer = server;
}).catch(() => {
  console.error("[DENUNCIAS-STATUS] falha inesperada ao iniciar listener");
});

void startDenunciaEvidenceSourceServer({
  host: process.env.DENUNCIAS_EVIDENCE_SOURCE_HOST,
  port: process.env.DENUNCIAS_EVIDENCE_SOURCE_PORT,
  secret: process.env.DENUNCIAS_BRIDGE_SECRET ?? "",
  maxFileBytes: evidenceMaxFileBytesFromEnv(process.env.DENUNCIAS_EVIDENCE_MAX_FILE_MB),
}).then((server) => {
  if (shuttingDown && server) {
    void stopDenunciaEvidenceSourceServer(server);
    return;
  }
  evidenceSourceServer = server;
}).catch(() => {
  console.error("[DENUNCIAS-EVIDENCE-SOURCE] falha inesperada ao iniciar listener");
});

function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  stopRotatingPresence();
  denunciaEvidenceSyncWorker.stop();
  if (statusServer) {
    statusServer.closeIdleConnections();
    statusServer.closeAllConnections();
    statusServer.close();
  }
  void stopDenunciaEvidenceSourceServer(evidenceSourceServer);
  client.destroy();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

void client.login(token).catch(() => {
  console.error("[DISCORD] falha ao iniciar cliente");
  process.exitCode = 1;
  shutdown();
});
