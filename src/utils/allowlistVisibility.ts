import { PermissionFlagsBits } from "discord.js";
import type { GuildMember } from "discord.js";

const DISCORD_ROLE_ID_PATTERN = /^[1-9]\d{16,19}$/;

function uniqueValidRoleIds(roleIds: readonly string[]): string[] {
  return [
    ...new Set(
      roleIds.filter((roleId) => DISCORD_ROLE_ID_PATTERN.test(roleId)),
    ),
  ];
}

export function parseAllowlistViewRoleIds(value: string | undefined): string[] {
  return uniqueValidRoleIds(
    value?.split(",").map((roleId) => roleId.trim()) ?? [],
  );
}

export function getConfiguredAllowlistViewRoleIds(
  environment: NodeJS.ProcessEnv = process.env,
): string[] {
  return parseAllowlistViewRoleIds(environment.ALLOWLIST_VIEW_ROLE_IDS);
}

export function canCloseAllowlist(
  member: Pick<GuildMember, "roles">,
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  // A configuracao da Allowlist define, intencionalmente, visibilidade e fechamento.
  const roleIds = getConfiguredAllowlistViewRoleIds(environment);
  return (
    roleIds.length === 3 &&
    roleIds.some((roleId) => member.roles.cache.has(roleId))
  );
}

interface BuildAllowlistPermissionOverwritesInput {
  everyoneRoleId: string;
  botUserId: string;
  authorId: string;
  viewRoleIds: readonly string[];
}

export function buildAllowlistPermissionOverwrites(
  input: BuildAllowlistPermissionOverwritesInput,
) {
  return [
    {
      id: input.everyoneRoleId,
      deny: [PermissionFlagsBits.ViewChannel],
    },
    {
      id: input.botUserId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageChannels,
      ],
    },
    {
      id: input.authorId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
      ],
    },
    ...uniqueValidRoleIds(input.viewRoleIds).map((roleId) => ({
      id: roleId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
      ],
    })),
  ];
}
