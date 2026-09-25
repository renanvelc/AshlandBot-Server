import type { GuildMember, PartialGuildMember } from "discord.js";
import { sendMemberLog } from "../services/memberLogService.js";
import {
  buildMemberLeaveLogMessage,
  tryGetMemberAvatarUrl,
} from "../utils/memberLogView.js";

export interface GuildMemberRemoveDependencies {
  sendLog?: typeof sendMemberLog;
  now?: () => number;
  guildId?: string;
}

export async function handleGuildMemberRemove(
  member: GuildMember | PartialGuildMember,
  dependencies: GuildMemberRemoveDependencies = {},
): Promise<void> {
  const guildId = dependencies.guildId ?? process.env.GUILD_ID;
  if (!guildId || member.guild.id !== guildId) return;

  const occurredAt = (dependencies.now ?? Date.now)();
  const sendLog = dependencies.sendLog ?? sendMemberLog;

  try {
    await sendLog(
      member.guild,
      process.env.MEMBER_LEAVE_LOG_CHANNEL_ID,
      buildMemberLeaveLogMessage({
        userId: member.user.id,
        username: member.user.username,
        displayName: member.displayName,
        avatarUrl: tryGetMemberAvatarUrl(member.user),
        joinedTimestamp: member.joinedTimestamp,
        occurredAt,
      }),
      "saída",
    );
  } catch (error) {
    console.error(
      `[MEMBROS] Falha inesperada ao processar saída do usuário ${member.id}:`,
      error,
    );
  }
}
