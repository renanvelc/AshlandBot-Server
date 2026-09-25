import {
  ContainerBuilder,
  escapeMarkdown,
  MessageFlags,
  SectionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} from "discord.js";
import {
  ASHLAND_COLORS,
  buildV2AuxiliaryText,
  buildV2Separator,
} from "./componentsV2.js";
import { resolveMemberAvatarUrl } from "./memberLogView.js";

export interface SecurityMessagePayload {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: { parse: [] };
}

function discordTimestamp(timestamp: number, style: "F" | "R" = "F"): string {
  return `<t:${Math.floor(timestamp / 1_000)}:${style}>`;
}

function formatDays(days: number): string {
  return `${days} ${days === 1 ? "dia" : "dias"}`;
}

export function formatAccountAge(accountAgeMs: number): string {
  const totalMinutes = Math.max(0, Math.floor(accountAgeMs / 60_000));
  if (totalMinutes < 1) return "Menos de 1 minuto";

  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0
      ? `${days} ${days === 1 ? "dia" : "dias"} e ${hours} ${hours === 1 ? "hora" : "horas"}`
      : `${days} ${days === 1 ? "dia" : "dias"}`;
  }
  if (hours > 0) {
    return minutes > 0
      ? `${hours} ${hours === 1 ? "hora" : "horas"} e ${minutes} ${minutes === 1 ? "minuto" : "minutos"}`
      : `${hours} ${hours === 1 ? "hora" : "horas"}`;
  }
  return `${minutes} ${minutes === 1 ? "minuto" : "minutos"}`;
}

export function buildAccountAgeDeniedDm(data: {
  userId: string;
  createdTimestamp: number;
  accountAgeMs: number;
  minimumAgeDays: number;
}): SecurityMessagePayload {
  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.warning)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent("## Ashland — Acesso não autorizado"),
      new TextDisplayBuilder().setContent(
        `Olá, <@${data.userId}>.\n\n` +
          "Sua entrada na comunidade não pôde ser concluída porque sua conta do Discord ainda é muito recente. " +
          `Por segurança, exigimos que as contas tenham pelo menos **${formatDays(data.minimumAgeDays)}** de criação.`,
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `**Sua conta**\nCriada em: ${discordTimestamp(data.createdTimestamp)} (${discordTimestamp(data.createdTimestamp, "R")})\n` +
          `Idade aproximada: ${formatAccountAge(data.accountAgeMs)}\n\n` +
          `**Requisito**\nConta com pelo menos ${formatDays(data.minimumAgeDays)}.`,
      ),
      new TextDisplayBuilder().setContent(
        "Você poderá entrar novamente quando sua conta atingir o tempo mínimo exigido.\n\n" +
          "Caso acredite que isso seja um engano, procure a equipe da Ashland pelos meios oficiais disponíveis.",
      ),
    );

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}

export function buildAccountAgeSecurityLog(data: {
  userId: string;
  username: string;
  displayName?: string;
  avatarUrl?: string | null;
  createdTimestamp: number;
  accountAgeMs: number;
  minimumAgeDays: number;
  dmDelivered: boolean;
  kickSucceeded: boolean;
}): SecurityMessagePayload {
  const safeUsername = escapeMarkdown(data.username);
  const safeDisplayName = data.displayName ? escapeMarkdown(data.displayName) : undefined;
  const memberName = safeDisplayName && safeDisplayName !== safeUsername
    ? `${safeDisplayName} (@${safeUsername})`
    : `@${safeUsername}`;

  const section = new SectionBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent("## Conta abaixo da idade mínima"),
      new TextDisplayBuilder().setContent(
        `${memberName} tentou entrar no servidor com uma conta abaixo do tempo mínimo configurado.`,
      ),
    )
    .setThumbnailAccessory(
      new ThumbnailBuilder()
        .setURL(resolveMemberAvatarUrl(data.userId, data.avatarUrl))
        .setDescription(`Avatar de ${data.userId}`),
    );

  const action = data.kickSucceeded
    ? "Membro removido do servidor"
    : "Falha ao remover — intervenção da Staff necessária";

  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.warning)
    .addTextDisplayComponents(buildV2AuxiliaryText("Ashland • Segurança"))
    .addSectionComponents(section)
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `**Membro**\n${memberName}\n\n` +
          `**ID do Discord**\n\`${data.userId}\`\n\n` +
          `**Conta criada**\n${discordTimestamp(data.createdTimestamp)} (${discordTimestamp(data.createdTimestamp, "R")})\n\n` +
          `**Idade da conta**\n${formatAccountAge(data.accountAgeMs)}\n\n` +
          `**Idade mínima exigida**\n${formatDays(data.minimumAgeDays)}\n\n` +
          `**DM**\n${data.dmDelivered ? "Entregue" : "Não entregue"}\n\n` +
          `**Ação**\n${action}`,
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(buildV2AuxiliaryText("Ashland • Security Logs"));

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}
