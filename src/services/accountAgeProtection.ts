import type { GuildMember } from "discord.js";
import { sendMemberLog, type MemberLogSendResult } from "./memberLogService.js";
import {
  buildAccountAgeDeniedDm,
  buildAccountAgeSecurityLog,
} from "../utils/securityLogView.js";
import { accountAgeExitSuppressions } from "../utils/memberExitSuppression.js";
import { tryGetMemberAvatarUrl } from "../utils/memberLogView.js";

export const DAY_MS = 24 * 60 * 60 * 1_000;

interface EvaluatedAccountAge {
  minimumAgeDays: number;
  minimumAgeMs: number;
  accountAgeMs: number;
  createdTimestamp: number;
}

export type AccountAgeDecision =
  | ({ status: "accepted" } & EvaluatedAccountAge)
  | ({ status: "blocked" } & EvaluatedAccountAge)
  | {
      status: "fail_safe";
      reason: "configuration_missing" | "configuration_invalid" | "timestamp_invalid";
    };

export function evaluateAccountAge(
  minimumAgeDaysRaw: string | undefined,
  createdTimestamp: number | null | undefined,
  occurredAt: number,
): AccountAgeDecision {
  if (minimumAgeDaysRaw === undefined || minimumAgeDaysRaw.trim() === "") {
    return { status: "fail_safe", reason: "configuration_missing" };
  }

  const minimumAgeDays = Number(minimumAgeDaysRaw);
  const minimumAgeMs = minimumAgeDays * DAY_MS;
  if (
    !Number.isFinite(minimumAgeDays) ||
    minimumAgeDays < 0 ||
    !Number.isFinite(minimumAgeMs)
  ) {
    return { status: "fail_safe", reason: "configuration_invalid" };
  }

  if (
    createdTimestamp === null ||
    createdTimestamp === undefined ||
    !Number.isFinite(createdTimestamp) ||
    createdTimestamp <= 0 ||
    !Number.isFinite(occurredAt) ||
    createdTimestamp > occurredAt
  ) {
    return { status: "fail_safe", reason: "timestamp_invalid" };
  }

  const accountAgeMs = occurredAt - createdTimestamp;
  return {
    status: accountAgeMs < minimumAgeMs ? "blocked" : "accepted",
    minimumAgeDays,
    minimumAgeMs,
    accountAgeMs,
    createdTimestamp,
  };
}

export interface AccountAgeProtectionDependencies {
  sendSecurityLog?: (
    member: GuildMember,
    payload: ReturnType<typeof buildAccountAgeSecurityLog>,
  ) => Promise<MemberLogSendResult>;
  markExitSuppression?: (guildId: string, userId: string) => void;
  clearExitSuppression?: (guildId: string, userId: string) => void;
}

export interface AccountAgeProtectionResult {
  dmDelivered: boolean;
  kickSucceeded: boolean;
  securityLogStatus: MemberLogSendResult["status"] | "unexpected_failure";
}

export async function enforceMinimumAccountAge(
  member: GuildMember,
  decision: Extract<AccountAgeDecision, { status: "blocked" }>,
  dependencies: AccountAgeProtectionDependencies = {},
): Promise<AccountAgeProtectionResult> {
  let dmDelivered = false;
  try {
    await member.send(
      buildAccountAgeDeniedDm({
        userId: member.id,
        createdTimestamp: decision.createdTimestamp,
        accountAgeMs: decision.accountAgeMs,
        minimumAgeDays: decision.minimumAgeDays,
      }),
    );
    dmDelivered = true;
  } catch (error) {
    console.warn(
      `[SEGURANÇA] Não foi possível entregar a DM de idade mínima para ${member.id}:`,
      error,
    );
  }

  const markExitSuppression =
    dependencies.markExitSuppression ??
    ((guildId: string, userId: string) => accountAgeExitSuppressions.mark(guildId, userId));
  const clearExitSuppression =
    dependencies.clearExitSuppression ??
    ((guildId: string, userId: string) => accountAgeExitSuppressions.clear(guildId, userId));

  let kickSucceeded = false;
  try {
    markExitSuppression(member.guild.id, member.id);
  } catch (error) {
    console.error(
      `[SEGURANÇA] Não foi possível marcar a supressão de saída para ${member.id}; o kick continuará:`,
      error,
    );
  }
  try {
    await member.kick(
      `Conta abaixo da idade mínima configurada (${decision.minimumAgeDays} ${decision.minimumAgeDays === 1 ? "dia" : "dias"}).`,
    );
    kickSucceeded = true;
  } catch (error) {
    try {
      clearExitSuppression(member.guild.id, member.id);
    } catch (clearError) {
      console.error(
        `[SEGURANÇA] Não foi possível limpar a supressão de saída para ${member.id}:`,
        clearError,
      );
    }
    console.error(
      `[SEGURANÇA] Falha ao remover o membro ${member.id} por idade mínima:`,
      error,
    );
  }

  let payload: ReturnType<typeof buildAccountAgeSecurityLog>;
  try {
    payload = buildAccountAgeSecurityLog({
      userId: member.id,
      username: member.user.username,
      displayName: member.displayName,
      avatarUrl: tryGetMemberAvatarUrl(member.user),
      createdTimestamp: decision.createdTimestamp,
      accountAgeMs: decision.accountAgeMs,
      minimumAgeDays: decision.minimumAgeDays,
      dmDelivered,
      kickSucceeded,
    });
  } catch (error) {
    console.error(
      `[SEGURANÇA] Não foi possível montar o log de idade mínima para ${member.id}:`,
      error,
    );
    return { dmDelivered, kickSucceeded, securityLogStatus: "unexpected_failure" };
  }

  const sendSecurityLog = dependencies.sendSecurityLog ??
    ((targetMember: GuildMember, message: typeof payload) =>
      sendMemberLog(
        targetMember.guild,
        process.env.SECURITY_LOG_CHANNEL_ID,
        message,
        "segurança",
      ));

  let securityLogStatus: AccountAgeProtectionResult["securityLogStatus"];
  try {
    securityLogStatus = (await sendSecurityLog(member, payload)).status;
  } catch (error) {
    securityLogStatus = "unexpected_failure";
    console.error(
      `[SEGURANÇA] Falha inesperada ao registrar proteção de idade para ${member.id}:`,
      error,
    );
  }

  return { dmDelivered, kickSucceeded, securityLogStatus };
}
