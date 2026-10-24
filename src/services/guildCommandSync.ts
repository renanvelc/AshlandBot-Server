import { REST, Routes } from "discord.js";

type CommandDefinition = object;
type CommandRest = Pick<REST, "get" | "post" | "patch" | "delete">;

export const RETIRED_GUILD_COMMAND_NAMES = [
  "setupallowlist",
  "send-allowlist",
] as const;

interface ExistingGuildCommand {
  id: string;
  name: string;
  [key: string]: unknown;
}

export interface GuildCommandSyncLogger {
  log(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, metadata?: Record<string, unknown>): void;
}

export interface GuildCommandSyncResult {
  existing: number;
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
  preservedExternal: number;
  failed: Array<{ name: string; operation: "create" | "update" | "delete" }>;
}

const synchronizations = new Map<string, Promise<GuildCommandSyncResult>>();

function localizationMap(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter((entry): entry is [string, string] => typeof entry[1] === "string")
      .sort(([left], [right]) => left.localeCompare(right)),
  );
}

function normalizeChoice(value: unknown): Record<string, unknown> {
  const choice = value && typeof value === "object"
    ? value as Record<string, unknown>
    : {};
  return {
    name: typeof choice.name === "string" ? choice.name : "",
    name_localizations: localizationMap(choice.name_localizations),
    value: choice.value,
  };
}

function normalizeOption(value: unknown): Record<string, unknown> {
  const option = value && typeof value === "object"
    ? value as Record<string, unknown>
    : {};
  const normalized: Record<string, unknown> = {
    type: Number(option.type),
    name: typeof option.name === "string" ? option.name : "",
    name_localizations: localizationMap(option.name_localizations),
    description: typeof option.description === "string" ? option.description : "",
    description_localizations: localizationMap(option.description_localizations),
    required: option.required === true,
    autocomplete: option.autocomplete === true,
    choices: Array.isArray(option.choices) ? option.choices.map(normalizeChoice) : [],
    options: Array.isArray(option.options) ? option.options.map(normalizeOption) : [],
    channel_types: Array.isArray(option.channel_types)
      ? [...option.channel_types].map(Number).sort((left, right) => left - right)
      : [],
  };

  for (const key of ["min_value", "max_value", "min_length", "max_length"] as const) {
    if (option[key] !== undefined && option[key] !== null) normalized[key] = option[key];
  }
  return normalized;
}

export function normalizeGuildCommandDefinition(value: unknown): Record<string, unknown> {
  const command = value && typeof value === "object"
    ? value as Record<string, unknown>
    : {};
  return {
    type: command.type === undefined ? 1 : Number(command.type),
    name: typeof command.name === "string" ? command.name : "",
    name_localizations: localizationMap(command.name_localizations),
    description: typeof command.description === "string" ? command.description : "",
    description_localizations: localizationMap(command.description_localizations),
    options: Array.isArray(command.options) ? command.options.map(normalizeOption) : [],
    default_member_permissions: command.default_member_permissions == null
      ? null
      : String(command.default_member_permissions),
    dm_permission: command.dm_permission === undefined ? true : command.dm_permission === true,
    nsfw: command.nsfw === true,
  };
}

export function guildCommandDefinitionsEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(normalizeGuildCommandDefinition(left)) ===
    JSON.stringify(normalizeGuildCommandDefinition(right));
}

async function performGuildCommandSync(
  rest: CommandRest,
  applicationId: string,
  guildId: string,
  localCommands: CommandDefinition[],
  retiredCommandNames: readonly string[],
  logger: GuildCommandSyncLogger,
): Promise<GuildCommandSyncResult> {
  const collectionRoute = Routes.applicationGuildCommands(applicationId, guildId);
  const response = await rest.get(collectionRoute);
  if (!Array.isArray(response)) {
    throw new Error("O Discord retornou um catálogo de comandos inválido.");
  }
  const existing = response as ExistingGuildCommand[];
  const existingByName = new Map(existing.map((command) => [command.name, command]));
  const localNames = new Set(localCommands.map((command) =>
    String((command as Record<string, unknown>).name),
  ));
  const retiredNames = new Set(retiredCommandNames);
  const retiredCommands = existing.filter(
    (command) => retiredNames.has(command.name) && !localNames.has(command.name),
  );
  const result: GuildCommandSyncResult = {
    existing: existing.length,
    created: 0,
    updated: 0,
    deleted: 0,
    unchanged: 0,
    preservedExternal: existing.filter(
      (command) => !localNames.has(command.name) && !retiredNames.has(command.name),
    ).length,
    failed: [],
  };

  for (const command of retiredCommands) {
    try {
      await rest.delete(Routes.applicationGuildCommand(applicationId, guildId, command.id));
      result.deleted += 1;
      logger.log("[COMMAND-SYNC] comando aposentado removido", {
        name: command.name,
        commandId: command.id,
      });
    } catch {
      result.failed.push({ name: command.name, operation: "delete" });
      logger.error("[COMMAND-SYNC] falha ao remover comando aposentado", {
        name: command.name,
        commandId: command.id,
        operation: "delete",
      });
    }
  }

  for (const command of localCommands) {
    const name = String((command as Record<string, unknown>).name);
    const current = existingByName.get(name);
    if (!current) {
      try {
        await rest.post(collectionRoute, { body: command });
        result.created += 1;
        logger.log("[COMMAND-SYNC] comando criado", { name });
      } catch {
        result.failed.push({ name, operation: "create" });
        logger.error("[COMMAND-SYNC] falha ao criar comando", { name, operation: "create" });
      }
      continue;
    }

    if (guildCommandDefinitionsEqual(command, current)) {
      result.unchanged += 1;
      continue;
    }

    try {
      await rest.patch(
        Routes.applicationGuildCommand(applicationId, guildId, current.id),
        { body: command },
      );
      result.updated += 1;
      logger.log("[COMMAND-SYNC] comando atualizado", { name, commandId: current.id });
    } catch {
      result.failed.push({ name, operation: "update" });
      logger.error("[COMMAND-SYNC] falha ao atualizar comando", {
        name,
        commandId: current.id,
        operation: "update",
      });
    }
  }

  logger.log("[COMMAND-SYNC] reconciliação concluída", {
    created: result.created,
    updated: result.updated,
    deleted: result.deleted,
    unchanged: result.unchanged,
    preservedExternal: result.preservedExternal,
    failed: result.failed.length,
  });
  return result;
}

export function syncGuildCommands(
  rest: CommandRest,
  applicationId: string,
  guildId: string,
  localCommands: CommandDefinition[],
  logger: GuildCommandSyncLogger = console,
  retiredCommandNames: readonly string[] = RETIRED_GUILD_COMMAND_NAMES,
): Promise<GuildCommandSyncResult> {
  const key = `${applicationId}:${guildId}`;
  const active = synchronizations.get(key);
  if (active) return active;

  const synchronization = performGuildCommandSync(
    rest,
    applicationId,
    guildId,
    localCommands,
    retiredCommandNames,
    logger,
  ).finally(() => {
    if (synchronizations.get(key) === synchronization) synchronizations.delete(key);
  });
  synchronizations.set(key, synchronization);
  return synchronization;
}
