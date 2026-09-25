import type { GuildMember } from "discord.js";

export type VisitorRoleAssignmentResult =
  | { status: "configuration_missing" }
  | { status: "role_missing" }
  | { status: "already_present" }
  | { status: "added" }
  | { status: "add_failed"; error: unknown };

export async function assignVisitorRole(
  member: GuildMember,
  roleId: string | undefined,
): Promise<VisitorRoleAssignmentResult> {
  if (!roleId) {
    console.warn("[MEMBROS] VISITOR_ROLE_ID não foi configurada.");
    return { status: "configuration_missing" };
  }

  if (!member.guild.roles.cache.has(roleId)) {
    console.warn(`[MEMBROS] O cargo Visitante configurado não existe: ${roleId}.`);
    return { status: "role_missing" };
  }

  if (member.roles.cache.has(roleId)) {
    return { status: "already_present" };
  }

  try {
    await member.roles.add(roleId);
    return { status: "added" };
  } catch (error) {
    console.error(
      `[MEMBROS] Não foi possível atribuir o cargo Visitante ao usuário ${member.id}:`,
      error,
    );
    return { status: "add_failed", error };
  }
}
