import type { Client } from "discord.js";

export type GuildMemberCacheHydrationResult =
  | { status: "hydrated"; memberCount: number }
  | { status: "failed"; error: unknown };

export async function hydrateGuildMemberCache(
  client: Pick<Client, "guilds">,
  guildId: string,
): Promise<GuildMemberCacheHydrationResult> {
  try {
    const guild =
      client.guilds.cache.get(guildId) ??
      await client.guilds.fetch(guildId);
    const members = await guild.members.fetch();

    console.log(
      `[MEMBROS] Cache hidratado para a guild configurada: ${members.size} membros carregados.`,
    );
    return { status: "hydrated", memberCount: members.size };
  } catch (error) {
    console.error(
      "[MEMBROS] Não foi possível hidratar o cache de membros; o bot continuará normalmente:",
      error,
    );
    return { status: "failed", error };
  }
}
