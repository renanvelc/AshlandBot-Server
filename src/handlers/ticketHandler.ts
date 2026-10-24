import {
  APIEmbedField,
  ChannelType,
  EmbedBuilder,
  GuildMember,
  Message,
} from "discord.js";
import { serviceAssignmentStore } from "../data/serviceAssignmentStore.js";
import {
  denunciaEvidenceStore,
  RegisterDenunciaReportInput,
} from "../data/denunciaEvidenceStore.js";
import { bridgeCreatedTicket } from "../services/denunciasBridgeService.js";
import { splitLongEmbedFields } from "../utils/discordEmbed.js";
import { buildDenunciaStatusField } from "../utils/denunciaStatusPresentation.js";
import {
  buildTicketPermissionOverwrites,
  getTicketVisibilityRoleIds,
  INITIAL_TICKET_ROLE_IDS,
  parseGlobalTicketRoleIds,
} from "../utils/ticketVisibility.js";
import {
  buildServiceActionRow,
  buildServiceStateFields,
} from "./serviceAssignmentHandler.js";
import { buildDenunciaEvidenceCollectionMessage } from "./denunciaEvidenceHandler.js";
import {
  buildTicketServiceMessage,
  isCommonTicketType,
} from "../utils/ticketServiceView.js";
import { buildDenunciaServiceMessage } from "../utils/denunciaServiceView.js";
import { configuredIlegalCategoryId } from "../config/discordResources.js";

interface TicketData {
  name?: string;
  age?: string;
  history?: string;
  id?: string;
  reason?: string;
  subject?: string;
  description?: string;
  evidence?: string;
  steps?: string;
  location?: string;
  date?: string;
}

export interface CreateTicketDependencies {
  assignmentStore: Pick<
    typeof serviceAssignmentStore,
    "findByOriginalChannelName" | "registerService"
  >;
  reportStore: Pick<
    typeof denunciaEvidenceStore,
    "registerReport" | "setCollectionMessageId"
  >;
  bridgeCreatedTicket: typeof bridgeCreatedTicket;
}

const defaultCreateTicketDependencies: CreateTicketDependencies = {
  assignmentStore: serviceAssignmentStore,
  reportStore: denunciaEvidenceStore,
  bridgeCreatedTicket,
};

export const ILEGAL_TICKET_CATEGORY_ID = configuredIlegalCategoryId();

export function buildInitialDenunciaStatusFields(type: string): APIEmbedField[] {
  return type === "denuncia"
    ? [buildDenunciaStatusField("OPEN")]
    : [];
}

export function buildDenunciaReportRegistrationInput(
  context: Pick<
    RegisterDenunciaReportInput,
    "reportId" | "ticketChannelId" | "guildId" | "authorId"
  >,
  data: TicketData,
): RegisterDenunciaReportInput {
  return {
    ...context,
    involved: data.reason ?? "",
    approximateDate: data.date ?? "",
    description: data.description ?? "",
  };
}

export function buildInitialDenunciaDataFields(data: TicketData): APIEmbedField[] {
  return [
    {
      name: "ID/nome dos envolvidos",
      value: data.reason ?? "Não informado",
      inline: false,
    },
    {
      name: "Data e horário aproximados",
      value: data.date ?? "Não informado",
      inline: false,
    },
    {
      name: "Descrição clara do ocorrido",
      value: data.description ?? "Não informado",
      inline: false,
    },
  ];
}

export async function createTicket(
  interaction: any,
  type: string,
  data: TicketData,
  options: {
    skipInitialDefer?: boolean;
    denunciaReportId?: string;
  } = {},
  dependencies: CreateTicketDependencies = defaultCreateTicketDependencies,
) {
  
  if (!interaction.guild) {
    return;
  }

  if (!options.skipInitialDefer) {
    await interaction.deferReply({ ephemeral: true });
  }

  try {
    const member = interaction.member as GuildMember;
    const requesterUserId = interaction.user.id;

  const categoryIds: Record<string, string | undefined> = {
  suporte: process.env.SUPPORT_TICKET_CATEGORY_ID,
  denuncia: process.env.DENUNCIA_TICKET_CATEGORY_ID,
  bugs: process.env.BUGS_TICKET_CATEGORY_ID,
  eventos: process.env.EVENTOS_TICKET_CATEGORY_ID,
  creators: process.env.CREATORS_TICKET_CATEGORY_ID,
  lore: process.env.LORE_TICKET_CATEGORY_ID,
  financeiro: process.env.FINANCEIRO_TICKET_CATEGORY_ID,
  doacoes: process.env.DOACOES_TICKET_CATEGORY_ID,
  ilegal: ILEGAL_TICKET_CATEGORY_ID,
};

const categoryId = categoryIds[type];

    if (!categoryId) {
      await interaction.editReply({
        content: "❌ A categoria de tickets não foi configurada.",
      });

      return;
    }

    const globalTicketRoleIds = parseGlobalTicketRoleIds(
      process.env.GLOBAL_TICKET_ROLE_IDS,
    );

    /*
     * Define o nome do ticket de acordo com o tipo.
     */

    const typeNames: Record<string, string> = {
  suporte: "suporte",
  denuncia: "denuncia",
  bugs: "bugs",
  eventos: "eventos",
  creators: "creators",
  lore: "lore",
  financeiro: "financeiro",
  doacoes: "doacoes",
  ilegal: "ilegal",
};

    const ticketType = typeNames[type] ?? "ticket";
    const initialAssignedRoleId = INITIAL_TICKET_ROLE_IDS[ticketType] ?? null;
    const visibilityRoleIds = getTicketVisibilityRoleIds(
      ticketType,
      globalTicketRoleIds,
    );

    if (visibilityRoleIds.length === 0) {
      await interaction.editReply({
        content: "❌ Nenhum cargo com acesso global aos tickets foi configurado.",
      });

      return;
    }

    const initialRoleOverwriteCreated =
      initialAssignedRoleId !== null &&
      visibilityRoleIds.includes(initialAssignedRoleId) &&
      !globalTicketRoleIds.includes(initialAssignedRoleId);

    const username = member.user.username
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, "");

    const legacyTicketName = `${ticketType}-${username}`;
    const ticketName = `${legacyTicketName}-${member.id}`;

    /*
     * Verifica se o usuário já possui um ticket desse tipo.
     */

    const existingTicketByName = interaction.guild.channels.cache.find(
      (channel: any) =>
        channel.type === ChannelType.GuildText &&
        (channel.name === ticketName || channel.name === legacyTicketName)
    );
    const existingRegisteredTicket = dependencies.assignmentStore
      .findByOriginalChannelName(interaction.guild.id, "ticket", ticketName)
      .map((assignment) => interaction.guild.channels.cache.get(assignment.channelId))
      .find((channel) => channel?.type === ChannelType.GuildText);
    const existingTicket = existingTicketByName ?? existingRegisteredTicket;

    if (existingTicket) {
      await interaction.editReply({
        content: `❌ Você já possui um ticket aberto: ${existingTicket}`,
      });

      return;
    }

    /*
     * Permissões do ticket.
     */

    const permissionOverwrites = buildTicketPermissionOverwrites({
      everyoneRoleId: interaction.guild.roles.everyone.id,
      botUserId: interaction.client.user.id,
      authorId: member.id,
      visibilityRoleIds,
    });

    /*
 * Cria o canal dentro da categoria correspondente ao tipo.
 */

    const ticketChannel = await interaction.guild.channels.create({
      name: ticketName,
      type: ChannelType.GuildText,
      parent: categoryId,
      permissionOverwrites,
    });

    /*
     * Define o conteúdo da mensagem
     * de acordo com o tipo do atendimento.
     */

/*
 * Define o Embed da mensagem
 * de acordo com o tipo do atendimento.
 */

let initialMessage: Message;

if (isCommonTicketType(type)) {
  initialMessage = await ticketChannel.send(
    buildTicketServiceMessage({
      type,
      requesterMention: `${member}`,
      ticketData: data,
      assignedStaffId: null,
      assignedRoleId: initialAssignedRoleId,
    }),
  );
} else if (type === "denuncia") {
  initialMessage = await ticketChannel.send(
    buildDenunciaServiceMessage({
      authorId: member.id,
      involved: data.reason ?? "",
      approximateDate: data.date ?? "",
      description: data.description ?? "",
      reportStatus: "OPEN",
      assignedStaffId: null,
      assignedRoleId: initialAssignedRoleId,
    }),
  );
} else {
let ticketEmbed: EmbedBuilder;

if (type === "suporte") {
  ticketEmbed = new EmbedBuilder()
    .setTitle("Solicitação de Suporte")
    .setDescription(
      `Olá, ${member}!\n\n` +
      `Sua solicitação foi registrada. A equipe responsável irá atender você em breve.`
    )
    .addFields(
      {
        name: "Usuário",
        value: `${member}`,
        inline: true,
      },
      {
        name: "Assunto",
        value: data.subject ?? "Não informado",
        inline: true,
      },
      {
        name: "Descrição",
        value: data.description ?? "Não informado",
        inline: false,
      }
    )
    .setColor(0x5865F2)
    .setFooter({
      text: "Ashland Roleplay • Todos os direitos reservados",
    })
    .setTimestamp();

} else if (type === "bugs") {

  ticketEmbed = new EmbedBuilder()
    .setTitle("Novo Relatório de Bug")
    .setDescription(
      `Olá, ${member}!\n\n` +
      `Seu relatório foi registrado e será analisado pela equipe responsável.`
    )
    .addFields(
      {
        name: "Usuário",
        value: `${member}`,
        inline: true,
      },
      {
        name: "Título do bug",
        value: data.subject ?? "Não informado",
        inline: true,
      },
      {
        name: "Onde aconteceu?",
        value: data.location ?? "Não informado",
        inline: false,
      },
      {
        name: "Descrição",
        value: data.description ?? "Não informado",
        inline: false,
      },
      {
        name: "Como reproduzir?",
        value: data.steps ?? "Não informado",
        inline: false,
      },
      {
        name: "Evidências",
        value: data.evidence ?? "Nenhuma evidência informada.",
        inline: false,
      }
    )
    .setColor(0x8B0000)
    .setFooter({
      text: "Ashland Roleplay • Todos os direitos reservados",
    })
    .setTimestamp();

    } else if (type === "eventos") {

  ticketEmbed = new EmbedBuilder()
    .setTitle("Solicitação de Evento")
    .setDescription(
      `Olá, ${member}!\n\n` +
      `Sua solicitação de evento foi registrada e será analisada pela equipe responsável.`
    )
    .addFields(
      {
        name: "Usuário",
        value: `${member}`,
        inline: true,
      },
      {
        name: "Nome do evento",
        value: data.subject ?? "Não informado",
        inline: true,
      },
      {
        name: "Tipo de evento",
        value: data.reason ?? "Não informado",
        inline: true,
      },
      {
        name: "Data / período",
        value: data.date ?? "Não informado",
        inline: true,
      },
      {
        name: "Descrição",
        value: data.description ?? "Não informado",
        inline: false,
      },
      {
        name: "Informações adicionais",
        value: data.evidence ?? "Nenhuma informação adicional.",
        inline: false,
      }
    )
    .setColor(0x8B0000)
    .setFooter({
      text: "Ashland Roleplay • Todos os direitos reservados",
    })
    .setTimestamp();

    } else if (type === "creators") {

  ticketEmbed = new EmbedBuilder()
    .setTitle("Solicitação de Creator")
    .setDescription(
      "A solicitação foi registrada e será analisada pela equipe responsável."
    )
    .addFields(
      {
        name: "Usuário",
        value: `${member}`,
        inline: true,
      },
      {
        name: "Assunto",
        value: data.subject ?? "Não informado",
        inline: true,
      },
      {
        name: "Descrição",
        value: data.description ?? "Não informado",
        inline: false,
      }
    )
    .setColor(0x8B0000)
    .setFooter({
      text: "Ashland Roleplay • Todos os direitos reservados",
    })
    .setTimestamp();

    } else if (type === "lore") {

  ticketEmbed = new EmbedBuilder()
    .setTitle("Solicitação de Lore")
    .setDescription(
      "A solicitação relacionada à Lore foi registrada e será analisada pela equipe responsável."
    )
    .addFields(
      {
        name: "Usuário",
        value: `${member}`,
        inline: true,
      },
      {
        name: "Assunto",
        value: data.subject ?? "Não informado",
        inline: true,
      },
      {
        name: "Descrição",
        value: data.description ?? "Não informado",
        inline: false,
      }
    )
    .setColor(0x8B0000)
    .setFooter({
      text: "Ashland Roleplay • Todos os direitos reservados",
    })
    .setTimestamp();

    } else if (type === "financeiro") {

  ticketEmbed = new EmbedBuilder()
    .setTitle("Solicitação Financeira")
    .setDescription(
      "A solicitação financeira foi registrada e será analisada pela equipe responsável."
    )
    .addFields(
      {
        name: "Usuário",
        value: `${member}`,
        inline: true,
      },
      {
        name: "Assunto",
        value: data.subject ?? "Não informado",
        inline: true,
      },
      {
        name: "Descrição",
        value: data.description ?? "Não informado",
        inline: false,
      }
    )
    .setColor(0x8B0000)
    .setFooter({
      text: "Ashland Roleplay • Todos os direitos reservados",
    })
    .setTimestamp();

    } else if (type === "doacoes") {

  ticketEmbed = new EmbedBuilder()
    .setTitle("Solicitação de Doação")
    .setDescription(
      "Sua solicitação relacionada a doações foi registrada e será analisada pela equipe responsável."
    )
    .addFields(
      {
        name: "Usuário",
        value: `${member}`,
        inline: true,
      },
      {
        name: "Assunto",
        value: data.subject ?? "Não informado",
        inline: true,
      },
      {
        name: "Descrição",
        value: data.description ?? "Não informado",
        inline: false,
      }
    )
    .setColor(0x8B0000)
    .setFooter({
      text: "Ashland Roleplay • Todos os direitos reservados",
    })
    .setTimestamp();

} else {

  ticketEmbed = new EmbedBuilder()
    .setTitle(`Ticket de ${member.user.username}`)
    .setDescription(
      `Olá, ${member}!\n\n` +
      `Um membro da equipe irá atendê-lo em breve.`
    )
    .addFields({
      name: "Tipo",
      value: ticketType,
      inline: true,
    })
    .setColor(0x5865F2)
    .setFooter({
      text: "Ashland Roleplay • Todos os direitos reservados",
    })
    .setTimestamp();
}

/*
 * Enviar mensagem inicial do ticket.
 */

ticketEmbed.addFields(
  ...buildInitialDenunciaStatusFields(type),
  ...buildServiceStateFields(null, initialAssignedRoleId),
);

initialMessage = await ticketChannel.send({
  embeds: [splitLongEmbedFields(ticketEmbed)],
  components: [buildServiceActionRow("ticket", false)],
});
}

dependencies.assignmentStore.registerService({
  channelId: ticketChannel.id,
  guildId: interaction.guild.id,
  serviceKind: "ticket",
  ticketType,
  denunciaReportId: type === "denuncia" ? options.denunciaReportId ?? null : null,
  denunciaReportStatus: type === "denuncia" ? "OPEN" : null,
  requesterUserId,
  originalChannelName: ticketName,
  mainMessageId: initialMessage.id,
  assignedRoleId: initialAssignedRoleId,
  assignedRoleOverwriteCreated: initialRoleOverwriteCreated,
});

if (type === "denuncia" && options.denunciaReportId) {
  dependencies.reportStore.registerReport(
    buildDenunciaReportRegistrationInput(
      {
        reportId: options.denunciaReportId,
        ticketChannelId: ticketChannel.id,
        guildId: interaction.guild.id,
        authorId: requesterUserId,
      },
      data,
    ),
  );

  const evidenceCollectionMessage = await ticketChannel.send(
    buildDenunciaEvidenceCollectionMessage(options.denunciaReportId),
  );
  dependencies.reportStore.setCollectionMessageId(
    options.denunciaReportId,
    ticketChannel.id,
    evidenceCollectionMessage.id,
  );
}

    /*
     * Confirmação para o usuário.
     */

    await interaction.editReply({
      content: `✅ Seu ticket foi criado: ${ticketChannel}`,
    });

    if (type === "denuncia" && options.denunciaReportId) {
      void dependencies.bridgeCreatedTicket({
        ticketType,
        reportId: options.denunciaReportId,
        guildId: interaction.guild.id,
        ticketChannelId: ticketChannel.id,
        authorId: member.id,
        authorDisplayName: member.displayName,
        involved: data.reason ?? "",
        approximateDate: data.date ?? "",
        description: data.description ?? "",
      }).catch(() => {
        console.error("[DENUNCIAS-BRIDGE] falha inesperada", {
          reportId: options.denunciaReportId,
          ticketChannelId: ticketChannel.id,
        });
      });
    }

  } catch (error) {
    console.error("❌ Erro ao criar ticket:", error);

    if (interaction.deferred) {
      await interaction.editReply({
        content: "❌ Ocorreu um erro ao criar o ticket.",
      });
    }
  }
}
