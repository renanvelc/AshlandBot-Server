import { PermissionFlagsBits } from "discord.js";
import {
  configuredAdditionalViewRoleIds,
  configuredInitialTicketRoleIds,
} from "../config/discordResources.js";

export const INITIAL_TICKET_ROLE_IDS = configuredInitialTicketRoleIds();

const ADDITIONAL_VIEW_ROLE_IDS = configuredAdditionalViewRoleIds();

const DISCORD_ROLE_ID_PATTERN = /^[1-9]\d{16,19}$/;

function uniqueValidRoleIds(
  roleIds: readonly (string | null | undefined)[],
): string[] {
  return [
    ...new Set(
      roleIds.filter(
        (roleId): roleId is string =>
          typeof roleId === "string" && DISCORD_ROLE_ID_PATTERN.test(roleId),
      ),
    ),
  ];
}

export function parseGlobalTicketRoleIds(value: string | undefined): string[] {
  return uniqueValidRoleIds(value?.split(",").map((roleId) => roleId.trim()) ?? []);
}

export function getTicketVisibilityRoleIds(
  ticketType: string,
  globalTicketRoleIds: readonly string[],
): string[] {
  return uniqueValidRoleIds([
    ...globalTicketRoleIds,
    ...(ADDITIONAL_VIEW_ROLE_IDS[ticketType] ?? []),
    INITIAL_TICKET_ROLE_IDS[ticketType],
  ]);
}

interface BuildTicketPermissionOverwritesInput {
  everyoneRoleId: string;
  botUserId: string;
  authorId: string;
  visibilityRoleIds: readonly string[];
}

export function buildTicketPermissionOverwrites(
  input: BuildTicketPermissionOverwritesInput,
) {
  const roleOverwrites = uniqueValidRoleIds(input.visibilityRoleIds).map((roleId) => ({
    id: roleId,
    allow: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
    ],
  }));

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
    ...roleOverwrites,
  ];
}
