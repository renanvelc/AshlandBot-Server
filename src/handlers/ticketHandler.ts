import {
  APIEmbedField,
  ChannelType,
  EmbedBuilder,
  GuildMember,
  PermissionFlagsBits,
} from "discord.js";
import { serviceAssignmentStore } from "../data/serviceAssignmentStore.js";
import { denunciaEvidenceStore } from "../data/denunciaEvidenceStore.js";
import { bridgeCreatedTicket } from "../services/denunciasBridgeService.js";
import { splitLongEmbedFields } from "../utils/discordEmbed.js";
import { buildDenunciaStatusField } from "../utils/denunciaStatusPresentation.js";
import {
  buildServiceActionRow,
  buildServiceStateFields,
} from "./serviceAssignmentHandler.js";
import { buildDenunciaEvidenceCollectionMessage } from "./denunciaEvidenceHandler.js";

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

const INITIAL_TICKET_ROLE_IDS: Record<string, string | null> = {
  suporte: null,
  denuncia: "1542750669520244836",
  bugs: null,
  eventos: "1544080659386077224",
  creators: "1547745200942751864",
  lore: "1542739636898758706",
  financeiro: "1547745797586554910",
  doacoes: null,
};

export function buildInitialDenunciaStatusFields(type: string): APIEmbedField[] {
  return type === "denuncia"
    ? [buildDenunciaStatusField("OPEN")]
    : [];
}

export async function createTicket(
  interaction: any,
  type: string,
  data: TicketData,
  options: {
    skipInitialDefer?: boolean;
    denunciaReportId?: string;
  } = {},
) {
  
  if (!interaction.guild) {
    return;
  }

  if (!options.skipInitialDefer) {
    await interaction.deferReply({ ephemeral: true });
  }

  try {
    const member = interaction.member as GuildMember;

  const categoryIds: Record<string, string | undefined> = {
  suporte: process.env.SUPPORT_TICKET_CATEGORY_ID,
  denuncia: process.env.DENUNCIA_TICKET_CATEGORY_ID,
  bugs: process.env.BUGS_TICKET_CATEGORY_ID,
  eventos: process.env.EVENTOS_TICKET_CATEGORY_ID,
  creators: process.env.CREATORS_TICKET_CATEGORY_ID,
  lore: process.env.LORE_TICKET_CATEGORY_ID,
  financeiro: process.env.FINANCEIRO_TICKET_CATEGORY_ID,
  doacoes: process.env.DOACOES_TICKET_CATEGORY_ID,
};

const categoryId = categoryIds[type];

    if (!categoryId) {
      await interaction.editReply({
        content: "❌ A categoria de tickets não foi configurada.",
      });

      return;
    }

    const globalTicketRoleIds = [
      ...new Set(
        process.env.GLOBAL_TICKET_ROLE_IDS
          ?.split(",")
          .map((id) => id.trim())
          .filter(Boolean) ?? [],
      ),
    ];

    if (globalTicketRoleIds.length === 0) {
      await interaction.editReply({
        content: "❌ Nenhum cargo com acesso global aos tickets foi configurado.",
      });

      return;
    }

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
};

    const ticketType = typeNames[type] ?? "ticket";
    const initialAssignedRoleId = INITIAL_TICKET_ROLE_IDS[ticketType] ?? null;
    const initialRoleOverwriteCreated =
      initialAssignedRoleId !== null &&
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
    const existingRegisteredTicket = serviceAssignmentStore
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

    const permissionOverwrites = [
      {
        id: interaction.guild.roles.everyone.id,
        deny: [PermissionFlagsBits.ViewChannel],
      },

      {
        id: interaction.client.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.ManageChannels,
        ],
      },

      {
        id: member.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      },

      ...globalTicketRoleIds.map((roleId) => ({
        id: roleId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      })),

      ...(initialRoleOverwriteCreated
        ? [{
            id: initialAssignedRoleId,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
            ],
          }]
        : []),
    ];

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

} else if (type === "denuncia") {

  ticketEmbed = new EmbedBuilder()
    .setTitle("Nova Denúncia")
    .setDescription(
      "A denúncia foi registrada e será analisada pela equipe responsável."
    )
    .addFields(
      {
        name: "Denunciante",
        value: `${member}`,
        inline: true,
      },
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
      {
        name: "Prints, vídeos ou demais provas disponíveis",
        value: data.evidence ?? "Nenhuma prova informada.",
        inline: false,
      }
    )
    .setColor(0xED4245)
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

const initialMessage = await ticketChannel.send({
  embeds: [splitLongEmbedFields(ticketEmbed)],
  components: [buildServiceActionRow("ticket", false)],
});

serviceAssignmentStore.registerService({
  channelId: ticketChannel.id,
  guildId: interaction.guild.id,
  serviceKind: "ticket",
  ticketType,
  denunciaReportId: type === "denuncia" ? options.denunciaReportId ?? null : null,
  denunciaReportStatus: type === "denuncia" ? "OPEN" : null,
  originalChannelName: ticketName,
  mainMessageId: initialMessage.id,
  assignedRoleId: initialAssignedRoleId,
  assignedRoleOverwriteCreated: initialRoleOverwriteCreated,
});

if (type === "denuncia" && options.denunciaReportId) {
  denunciaEvidenceStore.registerReport({
    reportId: options.denunciaReportId,
    ticketChannelId: ticketChannel.id,
    guildId: interaction.guild.id,
    authorId: member.id,
  });

  const evidenceCollectionMessage = await ticketChannel.send(
    buildDenunciaEvidenceCollectionMessage(options.denunciaReportId),
  );
  denunciaEvidenceStore.setCollectionMessageId(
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
      void bridgeCreatedTicket({
        ticketType,
        reportId: options.denunciaReportId,
        guildId: interaction.guild.id,
        ticketChannelId: ticketChannel.id,
        authorId: member.id,
        authorDisplayName: member.displayName,
        involved: data.reason ?? "",
        approximateDate: data.date ?? "",
        description: data.description ?? "",
        evidence: data.evidence ?? "",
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
