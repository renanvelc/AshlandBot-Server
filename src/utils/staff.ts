import { GuildMember, PermissionFlagsBits } from "discord.js";

export function hasConfiguredStaffRole(member: GuildMember): boolean {
  const roleIds = process.env.ADMIN_ROLE_IDS
    ?.split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  return roleIds?.some((roleId) => member.roles.cache.has(roleId)) ?? false;
}

export function canManageTickets(member: GuildMember): boolean {
  return (
    member.permissions.has(PermissionFlagsBits.ManageChannels) ||
    hasConfiguredStaffRole(member)
  );
}
