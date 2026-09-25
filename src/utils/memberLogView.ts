import {
  ContainerBuilder,
  escapeMarkdown,
  MessageFlags,
  SectionBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
  type User,
} from "discord.js";
import {
  ASHLAND_COLORS,
  buildV2AuxiliaryText,
  buildV2Separator,
} from "./componentsV2.js";

export interface MemberLogMessage {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: { parse: [] };
}

export interface MemberJoinLogData {
  userId: string;
  username: string;
  displayName?: string;
  avatarUrl?: string | null;
  createdTimestamp: number;
  occurredAt: number;
}

export interface MemberLeaveLogData {
  userId: string;
  username: string;
  displayName?: string;
  avatarUrl?: string | null;
  joinedTimestamp: number | null;
  occurredAt: number;
}

function isValidStayRange(
  joinedTimestamp: number | null | undefined,
  leftTimestamp: number,
): joinedTimestamp is number {
  return (
    joinedTimestamp !== null &&
    joinedTimestamp !== undefined &&
    Number.isFinite(joinedTimestamp) &&
    Number.isFinite(leftTimestamp) &&
    joinedTimestamp <= leftTimestamp
  );
}

function discordTimestamp(timestamp: number, style: "F" | "R" = "F"): string {
  return `<t:${Math.floor(timestamp / 1_000)}:${style}>`;
}

function memberName(username: string, displayName?: string): string {
  const safeUsername = escapeMarkdown(username);
  const safeDisplayName = displayName ? escapeMarkdown(displayName) : undefined;

  if (safeDisplayName && safeDisplayName !== safeUsername) {
    return `${safeDisplayName} (@${safeUsername})`;
  }

  return `@${safeUsername}`;
}

function defaultAvatarUrl(userId: string): string {
  try {
    const index = Number((BigInt(userId) >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
  } catch {
    return "https://cdn.discordapp.com/embed/avatars/0.png";
  }
}

export function resolveMemberAvatarUrl(userId: string, avatarUrl?: string | null): string {
  if (avatarUrl) {
    try {
      const parsed = new URL(avatarUrl);
      if (parsed.protocol === "https:") return parsed.toString();
    } catch {
      // Usa o avatar padrão oficial do Discord abaixo.
    }
  }

  return defaultAvatarUrl(userId);
}

export function tryGetMemberAvatarUrl(
  user: Pick<User, "displayAvatarURL"> | null | undefined,
): string | undefined {
  try {
    return user?.displayAvatarURL({ size: 256 });
  } catch {
    return undefined;
  }
}

function buildMemberSection(
  heading: string,
  introduction: string,
  userId: string,
  avatarUrl?: string | null,
): SectionBuilder {
  return new SectionBuilder()
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## ${heading}`),
      new TextDisplayBuilder().setContent(introduction),
    )
    .setThumbnailAccessory(
      new ThumbnailBuilder()
        .setURL(resolveMemberAvatarUrl(userId, avatarUrl))
        .setDescription(`Avatar de ${userId}`),
    );
}

function formatDisplayedDuration(duration: string): string {
  if (duration === "Não disponível") return duration;
  if (duration.startsWith("Menos de")) return `${duration}.`;
  return `Aproximadamente ${duration.toLowerCase()}.`;
}

export function formatMemberStayDuration(
  joinedTimestamp: number | null | undefined,
  leftTimestamp: number,
): string {
  if (!isValidStayRange(joinedTimestamp, leftTimestamp)) {
    return "Não disponível";
  }

  const totalMinutes = Math.floor((leftTimestamp - joinedTimestamp) / 60_000);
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

export function buildMemberJoinLogMessage(data: MemberJoinLogData): MemberLogMessage {
  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.success)
    .addTextDisplayComponents(buildV2AuxiliaryText("Ashland • Registro de membros"))
    .addSectionComponents(
      buildMemberSection(
        "Membro entrou no servidor",
        `Boas-vindas, <@${data.userId}>!`,
        data.userId,
        data.avatarUrl,
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `**Membro**\n${memberName(data.username, data.displayName)}\n\n` +
          `**ID do Discord**\n\`${data.userId}\`\n\n` +
          `**Conta criada**\n${discordTimestamp(data.createdTimestamp)} (${discordTimestamp(data.createdTimestamp, "R")})\n\n` +
          `**Entrada no servidor**\n${discordTimestamp(data.occurredAt)} (${discordTimestamp(data.occurredAt, "R")})`,
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(buildV2AuxiliaryText("Ashland • Member Logs"));

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}

export function buildMemberLeaveLogMessage(data: MemberLeaveLogData): MemberLogMessage {
  const joinedAt = isValidStayRange(data.joinedTimestamp, data.occurredAt)
    ? `${discordTimestamp(data.joinedTimestamp)} (${discordTimestamp(data.joinedTimestamp, "R")})`
    : "Não disponível";
  const duration = formatDisplayedDuration(
    formatMemberStayDuration(data.joinedTimestamp, data.occurredAt),
  );

  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.error)
    .addTextDisplayComponents(buildV2AuxiliaryText("Ashland • Registro de membros"))
    .addSectionComponents(
      buildMemberSection(
        "Membro saiu do servidor",
        memberName(data.username, data.displayName),
        data.userId,
        data.avatarUrl,
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `**ID do Discord**\n\`${data.userId}\`\n\n` +
          `**Entrada no servidor**\n${joinedAt}\n\n` +
          `**Tempo no servidor**\n${duration}\n\n` +
          `**Saída do servidor**\n${discordTimestamp(data.occurredAt)} (${discordTimestamp(data.occurredAt, "R")})`,
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(buildV2AuxiliaryText("Ashland • Member Logs"));

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}
