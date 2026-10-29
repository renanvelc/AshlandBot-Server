import {
  ActionRowBuilder,
  ContainerBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
} from "discord.js";
import {
  ASHLAND_COLORS,
  buildV2Separator,
} from "./componentsV2.js";

export interface TicketPanelMessage {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
}

function buildTicketTypeMenuRow(): ActionRowBuilder<StringSelectMenuBuilder> {
  const menu = new StringSelectMenuBuilder()
    .setCustomId("ticket_type")
    .setPlaceholder("Selecione o tipo de atendimento")
    .addOptions(
      new StringSelectMenuOptionBuilder()
        .setLabel("Suporte")
        .setDescription("Precisa de ajuda com algum problema?")
        .setEmoji("🛠️")
        .setValue("suporte"),
      new StringSelectMenuOptionBuilder()
        .setLabel("Denúncia")
        .setDescription("Realizar uma denúncia")
        .setEmoji("🚨")
        .setValue("denuncia"),
      new StringSelectMenuOptionBuilder()
        .setLabel("Bugs")
        .setDescription("Reportar um bug ou problema técnico")
        .setEmoji("⚙️")
        .setValue("bugs"),
      new StringSelectMenuOptionBuilder()
        .setLabel("Eventos")
        .setDescription("Dúvidas, sugestões ou informações sobre eventos")
        .setEmoji("🎉")
        .setValue("eventos"),
      new StringSelectMenuOptionBuilder()
        .setLabel("Creators")
        .setDescription("Atendimento relacionado a criadores de conteúdo")
        .setEmoji("🎥")
        .setValue("creators"),
      new StringSelectMenuOptionBuilder()
        .setLabel("Lore")
        .setDescription("Dúvidas ou assuntos relacionados à lore do servidor")
        .setEmoji("📖")
        .setValue("lore"),
      new StringSelectMenuOptionBuilder()
        .setLabel("Financeiro")
        .setDescription("Assuntos financeiros do servidor")
        .setEmoji("💰")
        .setValue("financeiro"),
      new StringSelectMenuOptionBuilder()
        .setLabel("Doações")
        .setDescription("Dúvidas ou assuntos relacionados a doações")
        .setEmoji("💎")
        .setValue("doacoes"),
      new StringSelectMenuOptionBuilder()
        .setLabel("Ilegal")
        .setDescription("Atendimento relacionado a assuntos ilegais")
        .setEmoji("⚖️")
        .setValue("ilegal"),
      new StringSelectMenuOptionBuilder()
        .setLabel("Fraternidade")
        .setDescription("Assumir, trazer ou tratar assuntos de fraternidades")
        .setEmoji("🤝")
        .setValue("fraternidade"),
      new StringSelectMenuOptionBuilder()
        .setLabel("Universidade")
        .setDescription("Docência, matrículas, cursos e assuntos universitários")
        .setEmoji("🎓")
        .setValue("universidade"),
      new StringSelectMenuOptionBuilder()
        .setLabel("Parcerias")
        .setDescription("Parcerias com lojas de roupas, cabelos e outros serviços para FiveM")
        .setEmoji("🏪")
        .setValue("parcerias"),
    );

  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

export function buildTicketPanelView(): ContainerBuilder[] {
  const container = new ContainerBuilder()
    .setAccentColor(ASHLAND_COLORS.primary)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent("# Central de Atendimento"),
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        "Bem-vindo(a) à **Central de Atendimento do Ashland RP**\n\n" +
          "Precisa de ajuda ou deseja entrar em contato com nossa equipe?\n\n" +
          "Selecione abaixo o **tipo de atendimento** que melhor corresponde à sua necessidade.",
      ),
    )
    .addSeparatorComponents(buildV2Separator())
    .addActionRowComponents(buildTicketTypeMenuRow());

  return [container];
}

export function buildTicketPanelMessage(): TicketPanelMessage {
  return {
    components: buildTicketPanelView(),
    flags: MessageFlags.IsComponentsV2,
  };
}
