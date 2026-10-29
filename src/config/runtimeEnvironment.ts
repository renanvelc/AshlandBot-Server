import { config as loadDotEnv } from "dotenv";
import { resolve } from "node:path";

export type AppEnvironment = "development" | "production";
type Environment = NodeJS.ProcessEnv;

const PRODUCTION_DATABASE_RELATIVE_PATH = "./data/ashlandbot.sqlite";
const DEVELOPMENT_ENV_FILE = ".env.development";
const PRODUCTION_ENV_FILE = ".env";

export const DEVELOPMENT_REQUIRED_DISCORD_RESOURCES = [
  "VISITOR_ROLE_ID",
  "MEMBER_JOIN_LOG_CHANNEL_ID",
  "MEMBER_LEAVE_LOG_CHANNEL_ID",
  "SECURITY_LOG_CHANNEL_ID",
  "ADMIN_ROLE_IDS",
  "GLOBAL_TICKET_ROLE_IDS",
  "TICKET_PANEL_CHANNEL_ID",
  "PROPOSTA_CHANNEL_ID",
  "PROPOSTA_CATEGORY_ID",
  "SUGGESTION_CHANNEL_ID",
  "SUPPORT_TICKET_CATEGORY_ID",
  "DENUNCIA_TICKET_CATEGORY_ID",
  "BUGS_TICKET_CATEGORY_ID",
  "EVENTOS_TICKET_CATEGORY_ID",
  "CREATORS_TICKET_CATEGORY_ID",
  "LORE_TICKET_CATEGORY_ID",
  "FINANCEIRO_TICKET_CATEGORY_ID",
  "DOACOES_TICKET_CATEGORY_ID",
  "ILEGAL_TICKET_CATEGORY_ID",
  "FRATERNIDADE_TICKET_CATEGORY_ID",
  "UNIVERSIDADE_TICKET_CATEGORY_ID",
  "PARCERIAS_TICKET_CATEGORY_ID",
  "LOG_CHANNEL_ID",
  "RULES_CHANNEL_ID",
  "TICKET_INITIAL_ROLE_IDS_JSON",
  "TICKET_ADDITIONAL_VIEW_ROLE_IDS_JSON",
  "CLAIM_AREA_BYPASS_ROLE_IDS",
  "DENUNCIA_PARTICIPANT_MANAGER_ROLE_IDS",
  "DENUNCIAS_BRIDGE_URL",
  "DENUNCIAS_STATUS_BRIDGE_HOST",
  "DENUNCIAS_STATUS_BRIDGE_PORT",
  "DENUNCIAS_EVIDENCE_SOURCE_HOST",
  "DENUNCIAS_EVIDENCE_SOURCE_PORT",
] as const;

const DISCORD_ID = /^[1-9]\d{16,19}$/;
const DEVELOPMENT_LIST_RESOURCE_KEYS = new Set([
  "ADMIN_ROLE_IDS",
  "GLOBAL_TICKET_ROLE_IDS",
  "CLAIM_AREA_BYPASS_ROLE_IDS",
  "DENUNCIA_PARTICIPANT_MANAGER_ROLE_IDS",
]);
const DEVELOPMENT_JSON_RESOURCE_KEYS = new Set([
  "TICKET_INITIAL_ROLE_IDS_JSON",
  "TICKET_ADDITIONAL_VIEW_ROLE_IDS_JSON",
]);

function requiredValue(environment: Environment, key: string): string {
  const value = environment[key]?.trim();
  if (!value) throw new Error(`[CONFIG] ${key} é obrigatório.`);
  return value;
}

export function parseAppEnvironment(environment: Environment): AppEnvironment {
  const value = environment.APP_ENV?.trim().toLowerCase();
  if (value !== "development" && value !== "production") {
    throw new Error("[CONFIG] APP_ENV deve ser explicitamente 'development' ou 'production'.");
  }
  return value;
}

export function resolveSqliteDatabasePath(
  environment: Environment,
  cwd = process.cwd(),
): string {
  const appEnvironment = parseAppEnvironment(environment);
  const configuredPath = environment.SQLITE_DB_PATH?.trim();
  if (appEnvironment === "development" && !configuredPath) {
    throw new Error("[CONFIG] SQLITE_DB_PATH é obrigatório no ambiente development.");
  }

  const databasePath = resolve(cwd, configuredPath || PRODUCTION_DATABASE_RELATIVE_PATH);
  if (appEnvironment === "development") {
    const protectedProductionPath = resolve(
      cwd,
      environment.PRODUCTION_SQLITE_DB_PATH?.trim() || PRODUCTION_DATABASE_RELATIVE_PATH,
    );
    if (databasePath.toLowerCase() === protectedProductionPath.toLowerCase()) {
      throw new Error("[CONFIG] development não pode utilizar o banco SQLite de production.");
    }
  }
  return databasePath;
}

export interface DiscordRuntimeIdentity {
  token: string;
  clientId: string;
  guildId: string;
}

export function resolveDiscordRuntimeIdentity(
  environment: Environment,
): DiscordRuntimeIdentity {
  const appEnvironment = parseAppEnvironment(environment);
  if (appEnvironment === "production") {
    return {
      token: requiredValue(environment, "DISCORD_TOKEN"),
      clientId: requiredValue(environment, "CLIENT_ID"),
      guildId: requiredValue(environment, "GUILD_ID"),
    };
  }

  const identity = {
    token: requiredValue(environment, "NEXORE_DISCORD_TOKEN"),
    clientId: requiredValue(environment, "NEXORE_CLIENT_ID"),
    guildId: requiredValue(environment, "NEXORE_GUILD_ID"),
  };
  if (!DISCORD_ID.test(identity.clientId) || !DISCORD_ID.test(identity.guildId)) {
    throw new Error("[CONFIG] NEXORE_CLIENT_ID e NEXORE_GUILD_ID devem ser IDs Discord válidos.");
  }
  if (environment.DISCORD_TOKEN && environment.DISCORD_TOKEN === identity.token) {
    throw new Error("[CONFIG] o token do Nexore não pode ser igual ao token configurado para production.");
  }
  if (environment.CLIENT_ID && environment.CLIENT_ID === identity.clientId) {
    throw new Error("[CONFIG] NEXORE_CLIENT_ID não pode apontar para a aplicação de production.");
  }
  if (environment.GUILD_ID && environment.GUILD_ID === identity.guildId) {
    throw new Error("[CONFIG] NEXORE_GUILD_ID não pode apontar para a guild de production.");
  }
  if (environment.NEXORE_RESOURCES_CONFIRMED?.trim().toLowerCase() !== "true") {
    throw new Error("[CONFIG] confirme os recursos de teste com NEXORE_RESOURCES_CONFIRMED=true.");
  }

  const missingResources = DEVELOPMENT_REQUIRED_DISCORD_RESOURCES.filter(
    (key) => !environment[key]?.trim(),
  );
  if (missingResources.length > 0) {
    throw new Error(
      `[CONFIG] recursos de development ausentes: ${missingResources.join(", ")}.`,
    );
  }
  for (const key of DEVELOPMENT_REQUIRED_DISCORD_RESOURCES) {
    if (DEVELOPMENT_JSON_RESOURCE_KEYS.has(key)) {
      try {
        JSON.parse(environment[key] as string);
      } catch {
        throw new Error(`[CONFIG] ${key} deve conter JSON válido.`);
      }
      continue;
    }
    if (DEVELOPMENT_LIST_RESOURCE_KEYS.has(key)) {
      const ids = (environment[key] as string).split(",").map((id) => id.trim());
      if (ids.length === 0 || ids.some((id) => !DISCORD_ID.test(id))) {
        throw new Error(`[CONFIG] ${key} deve conter somente IDs Discord válidos.`);
      }
      continue;
    }
    if (key.endsWith("_ID") && !DISCORD_ID.test(environment[key] as string)) {
      throw new Error(`[CONFIG] ${key} deve ser um ID Discord válido.`);
    }
  }

  const developmentBridgeSecret = requiredValue(environment, "NEXORE_DENUNCIAS_BRIDGE_SECRET");
  if (
    environment.DENUNCIAS_BRIDGE_SECRET &&
    environment.DENUNCIAS_BRIDGE_SECRET === developmentBridgeSecret
  ) {
    throw new Error("[CONFIG] o segredo da bridge Nexore não pode reutilizar o segredo de production.");
  }
  environment.DENUNCIAS_BRIDGE_SECRET = developmentBridgeSecret;
  return identity;
}

export function applyDiscordRuntimeIdentity(
  environment: Environment,
  identity: DiscordRuntimeIdentity,
): void {
  // Os demais módulos consomem GUILD_ID em tempo de evento. No development,
  // ele sempre é derivado da identidade Nexore já validada, nunca de fallback.
  environment.GUILD_ID = identity.guildId;
  environment.CLIENT_ID = identity.clientId;
}

export function loadSelectedEnvironmentFile(
  environment: Environment = process.env,
  cwd = process.cwd(),
): void {
  const appEnvironment = parseAppEnvironment(environment);
  if (environment.ASHLAND_SKIP_ENV_FILE === "true") return;
  const configuredFile = environment.APP_ENV_FILE?.trim();
  const fileName = configuredFile || (
    appEnvironment === "development" ? DEVELOPMENT_ENV_FILE : PRODUCTION_ENV_FILE
  );
  loadDotEnv({ path: resolve(cwd, fileName), override: false, quiet: true });
}

loadSelectedEnvironmentFile();

export function getAppEnvironment(): AppEnvironment {
  return parseAppEnvironment(process.env);
}

export function getSqliteDatabasePath(): string {
  return resolveSqliteDatabasePath(process.env);
}
