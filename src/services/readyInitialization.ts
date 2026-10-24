export interface ReadyInitializationLogger {
  log(message: string): void;
  error(message: string, error?: unknown): void;
}

export interface ReadyInitializationDependencies {
  hydrateMembers: () => Promise<unknown>;
  syncCommands: () => Promise<unknown>;
  logger?: ReadyInitializationLogger;
}

async function runStage(
  name: string,
  action: () => Promise<unknown> | unknown,
  logger: ReadyInitializationLogger,
): Promise<void> {
  try {
    await action();
    logger.log(`[STARTUP] ${name} concluído.`);
  } catch (error) {
    logger.error(`[STARTUP] ${name} falhou.`, error);
  }
}

export async function runReadyInitialization(
  dependencies: ReadyInitializationDependencies,
): Promise<void> {
  const logger = dependencies.logger ?? console;
  await runStage("hidratação de membros", dependencies.hydrateMembers, logger);
  await runStage("sincronização dos slash commands", dependencies.syncCommands, logger);
}
