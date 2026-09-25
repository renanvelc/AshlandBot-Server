import {
  PermissionFlagsBits,
  type Guild,
} from "discord.js";
import type { MemberLogMessage } from "../utils/memberLogView.js";

export type MemberLogSendResult =
  | { status: "sent" }
  | { status: "configuration_missing" }
  | { status: "channel_missing" }
  | { status: "channel_not_sendable" }
  | { status: "permission_missing" }
  | { status: "send_failed"; error: unknown };

export async function sendMemberLog(
  guild: Guild,
  channelId: string | undefined,
  payload: MemberLogMessage,
  logKind: "entrada" | "saída" | "segurança",
): Promise<MemberLogSendResult> {
  if (!channelId) {
    console.warn(`[MEMBROS] Canal de log de ${logKind} não foi configurado.`);
    return { status: "configuration_missing" };
  }

  const channel =
    guild.channels.cache.get(channelId) ??
    (await guild.channels.fetch(channelId).catch(() => null));

  if (!channel) {
    console.warn(`[MEMBROS] Canal de log de ${logKind} não foi encontrado: ${channelId}.`);
    return { status: "channel_missing" };
  }

  if (!channel.isSendable()) {
    console.warn(`[MEMBROS] Canal de log de ${logKind} não permite envio de mensagens.`);
    return { status: "channel_not_sendable" };
  }

  const botMember = guild.members.me;
  const permissions = botMember ? channel.permissionsFor(botMember) : null;
  const sendPermission = channel.isThread()
    ? PermissionFlagsBits.SendMessagesInThreads
    : PermissionFlagsBits.SendMessages;

  if (!permissions?.has([PermissionFlagsBits.ViewChannel, sendPermission])) {
    console.warn(`[MEMBROS] Sem permissão para enviar o log de ${logKind} no canal configurado.`);
    return { status: "permission_missing" };
  }

  try {
    await channel.send(payload);
    return { status: "sent" };
  } catch (error) {
    console.error(`[MEMBROS] Não foi possível enviar o log de ${logKind}:`, error);
    return { status: "send_failed", error };
  }
}
