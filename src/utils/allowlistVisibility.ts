import { PermissionFlagsBits } from "discord.js";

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
