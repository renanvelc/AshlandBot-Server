import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  escapeMarkdown,
  MessageFlags,
  TextDisplayBuilder,
} from "discord.js";
import type { ServiceKind } from "../data/serviceAssignmentStore.js";
import {
  ASHLAND_COLORS,
  buildV2Separator,
  buildV2Title,
} from "./componentsV2.js";

const SERVICE_NAMES: Readonly<Record<string, string>> = {
  suporte: "Suporte",
  denuncia: "Denúncias",
  bugs: "Bugs",
  eventos: "Eventos",
  creators: "Creators",
  lore: "Lore",
  financeiro: "Financeiro",
  doacoes: "Doações",
  ilegal: "Ilegal",
  fraternidade: "Fraternidade",
  universidade: "Universidade",
  parcerias: "Parcerias",
};

export interface ServiceNotificationViewData {
  guildId: string;
  channelId: string;
  serviceKind: ServiceKind;
  ticketType: string | null;
  staffDisplayName: string;
}

export interface ServiceNotificationMessage {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: { parse: [] };
}

export function getServiceNotificationName(
  serviceKind: ServiceKind,
  ticketType: string | null,
): string | undefined {
  if (serviceKind === "proposal") return "Propostas de Comércios";
  return ticketType ? SERVICE_NAMES[ticketType] : undefined;
}

export function sanitizeServiceNotificationText(value: string): string {
  const normalized = value.trim().replace(/\s+/g, " ").slice(0, 100);
  if (!normalized) return "Membro da equipe";

  const neutralized = normalized
    .replace(/@/g, "＠")
    .replace(/</g, "‹")
    .replace(/>/g, "›")
    .replace(/:/g, "：")
    .replace(/\//g, "／")
    .replace(/\./g, "．");

  return escapeMarkdown(neutralized);
}

export function buildServiceNotificationMessage(
  data: ServiceNotificationViewData,
): ServiceNotificationMessage {
  const serviceName = getServiceNotificationName(data.serviceKind, data.ticketType);
  if (!serviceName) {
    throw new Error("Tipo de atendimento não suportado para notificação.");
  }

  const safeStaffName = sanitizeServiceNotificationText(data.staffDisplayName);
  const channelUrl = `https://discord.com/channels/${data.guildId}/${data.channelId}`;
  const linkButton = new ButtonBuilder()
    .setLabel("Ir para atendimento")
    .setStyle(ButtonStyle.Link)
    .setURL(channelUrl);

  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.primary)
    .addTextDisplayComponents(buildV2Title("Notificação de atendimento"))
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "Olá! Um membro da equipe Ashland está solicitando sua presença em um atendimento.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `**Atendimento:** ${serviceName}\n\n` +
          `**Solicitado por:** ${safeStaffName}`,
      ),
      new TextDisplayBuilder().setContent(
        "Acesse o canal abaixo para continuar seu atendimento.",
      ),
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(linkButton),
    );

  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}
