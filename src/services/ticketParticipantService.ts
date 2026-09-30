import {
  OverwriteType,
  PermissionFlagsBits,
  TextChannel,
} from "discord.js";
import { enqueueServiceAction } from "./serviceActionQueue.js";

const PARTICIPANT_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
] as const;

function hasExplicitParticipantAccess(channel: TextChannel, memberId: string): boolean {
  const overwrite = channel.permissionOverwrites.cache.get(memberId);
  return Boolean(
    overwrite?.type === OverwriteType.Member &&
    PARTICIPANT_PERMISSIONS.every((permission) => overwrite.allow.has(permission)),
  );
}

export async function grantTicketParticipantAccess(
  channel: TextChannel,
  memberId: string,
  reason: string,
): Promise<{ alreadyHadAccess: boolean }> {
  return enqueueServiceAction(channel.id, async () => {
    const alreadyHadAccess = hasExplicitParticipantAccess(channel, memberId);
    if (alreadyHadAccess) {
      return { alreadyHadAccess };
    }

    await channel.permissionOverwrites.edit(
      memberId,
      {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
      },
      { reason },
    );

    return { alreadyHadAccess };
  });
}
