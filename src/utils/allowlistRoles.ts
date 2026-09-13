import type { GuildMember } from "discord.js";

type AllowlistRoleMember = Pick<GuildMember, "roles">;

interface AllowlistMemberSource {
  members: {
    fetch(userId: string): Promise<GuildMember>;
  };
}

export type EnsureRoleResult = "added" | "already_present";

export type TryEnsureRoleResult =
  | { status: EnsureRoleResult }
  | { status: "add_failed"; error: unknown };

export interface AllowlistApprovalRoleResult {
  interviewRole: EnsureRoleResult;
  inProgressRole: "removed" | "not_present" | "remove_failed";
  removalError?: unknown;
}

export type RemoveInProgressRoleResult =
  | { status: "removed" | "not_present" }
  | { status: "remove_failed"; error: unknown };

export type CleanupInProgressRoleResult =
  | RemoveInProgressRoleResult
  | { status: "configuration_missing" }
  | { status: "member_unavailable"; error: unknown };

export async function ensureAllowlistInProgressRole(
  member: AllowlistRoleMember,
  inProgressRoleId: string,
): Promise<EnsureRoleResult> {
  if (member.roles.cache.has(inProgressRoleId)) {
    return "already_present";
  }

  await member.roles.add(inProgressRoleId);
  return "added";
}

export async function tryEnsureAllowlistInProgressRole(
  member: AllowlistRoleMember,
  inProgressRoleId: string,
): Promise<TryEnsureRoleResult> {
  try {
    return {
      status: await ensureAllowlistInProgressRole(member, inProgressRoleId),
    };
  } catch (error) {
    return { status: "add_failed", error };
  }
}

export async function removeAllowlistInProgressRole(
  member: AllowlistRoleMember,
  inProgressRoleId: string,
): Promise<RemoveInProgressRoleResult> {
  if (!member.roles.cache.has(inProgressRoleId)) {
    return { status: "not_present" };
  }

  try {
    await member.roles.remove(inProgressRoleId);
    return { status: "removed" };
  } catch (error) {
    return { status: "remove_failed", error };
  }
}

export async function cleanupAllowlistInProgressRole(
  guild: AllowlistMemberSource,
  userId: string,
  inProgressRoleId: string | undefined,
): Promise<CleanupInProgressRoleResult> {
  if (!inProgressRoleId) {
    return { status: "configuration_missing" };
  }

  let member: GuildMember;
  try {
    member = await guild.members.fetch(userId);
  } catch (error) {
    return { status: "member_unavailable", error };
  }

  return removeAllowlistInProgressRole(member, inProgressRoleId);
}

export async function applyAllowlistApprovalRoles(
  member: AllowlistRoleMember,
  interviewRoleId: string,
  inProgressRoleId: string,
): Promise<AllowlistApprovalRoleResult> {
  let interviewRole: EnsureRoleResult = "already_present";

  if (!member.roles.cache.has(interviewRoleId)) {
    await member.roles.add(interviewRoleId);
    interviewRole = "added";
  }

  const removalResult = await removeAllowlistInProgressRole(
    member,
    inProgressRoleId,
  );

  if (removalResult.status === "remove_failed") {
    return {
      interviewRole,
      inProgressRole: "remove_failed",
      removalError: removalResult.error,
    };
  }

  return { interviewRole, inProgressRole: removalResult.status };
}
