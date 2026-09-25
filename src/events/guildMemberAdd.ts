import type { GuildMember } from "discord.js";
import { sendMemberLog } from "../services/memberLogService.js";
import {
  buildMemberJoinLogMessage,
  tryGetMemberAvatarUrl,
} from "../utils/memberLogView.js";
import { assignVisitorRole } from "../utils/visitorRole.js";
import {
  enforceMinimumAccountAge,
  evaluateAccountAge,
} from "../services/accountAgeProtection.js";

export interface GuildMemberAddDependencies {
  assignRole?: typeof assignVisitorRole;
  sendLog?: typeof sendMemberLog;
  now?: () => number;
  guildId?: string;
}

export async function handleGuildMemberAdd(
  member: GuildMember,
  dependencies: GuildMemberAddDependencies = {},
): Promise<void> {
  const guildId = dependencies.guildId ?? process.env.GUILD_ID;
  if (!guildId || member.guild.id !== guildId) return;

  const occurredAt = (dependencies.now ?? Date.now)();
  const sendLog = dependencies.sendLog ?? sendMemberLog;

  if (!member.user.bot && !member.user.system) {
    let accountAgeDecision;
    try {
      accountAgeDecision = evaluateAccountAge(
        process.env.MIN_ACCOUNT_AGE_DAYS,
        member.user.createdTimestamp,
        occurredAt,
      );
    } catch (error) {
      console.warn(
        `[SEGURANÇA] Erro inesperado ao avaliar a idade da conta ${member.id}; entrada normal preservada:`,
        error,
      );
    }

    if (accountAgeDecision?.status === "blocked") {
      try {
        await enforceMinimumAccountAge(member, accountAgeDecision);
      } catch (error) {
        console.error(
          `[SEGURANÇA] Falha inesperada após classificar ${member.id} abaixo da idade mínima:`,
          error,
        );
      }
      return;
    }

    if (accountAgeDecision?.status === "fail_safe") {
      console.warn(
        `[SEGURANÇA] Proteção de idade não aplicada a ${member.id} (${accountAgeDecision.reason}); entrada normal preservada.`,
      );
    }
  }

  const tasks: Promise<unknown>[] = [
    sendLog(
      member.guild,
      process.env.MEMBER_JOIN_LOG_CHANNEL_ID,
      buildMemberJoinLogMessage({
        userId: member.user.id,
        username: member.user.username,
        displayName: member.displayName,
        avatarUrl: tryGetMemberAvatarUrl(member.user),
        createdTimestamp: member.user.createdTimestamp,
        occurredAt,
      }),
      "entrada",
    ),
  ];

  if (!member.user.bot && !member.user.system) {
    const assignRole = dependencies.assignRole ?? assignVisitorRole;
    tasks.push(assignRole(member, process.env.VISITOR_ROLE_ID));
  }

  const results = await Promise.allSettled(tasks);
  for (const result of results) {
    if (result.status === "rejected") {
      console.error(
        `[MEMBROS] Falha inesperada ao processar entrada do usuário ${member.id}:`,
        result.reason,
      );
    }
  }
}
