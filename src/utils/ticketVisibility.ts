import { PermissionFlagsBits } from "discord.js";

export const INITIAL_TICKET_ROLE_IDS: Readonly<Record<string, string | null>> = {
  suporte: "1520918376065798326",
  denuncia: "1542750669520244836",
  bugs: null,
  eventos: "1544080659386077224",
  creators: "1547745200942751864",
  lore: "1542739636898758706",
  financeiro: "1547745797586554910",
  doacoes: null,
  ilegal: "1547745566291787868",
};

const ADDITIONAL_VIEW_ROLE_IDS: Readonly<Record<string, readonly string[]>> = {
  suporte: [],
  denuncia: ["1548455499870113882"],
  bugs: ["1520918376065798326"],
  eventos: ["1520917936888352828", "1548455576835596348"],
  creators: ["1548455771333853407"],
  lore: ["1548455429808455740"],
  financeiro: ["1548456155028922518"],
  doacoes: [],
  ilegal: ["1547745566291787868", "1548456025508675697"],
  proposta: ["1547745022290432043", "1548455755815063572"],
};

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
