import {
  ActionRowBuilder,
  Collection,
  Interaction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";

import {
  requestCloseTicket,
  confirmCloseTicket,
  cancelCloseTicket,
} from "../handlers/closeTicket.js";

import { pingCommand } from "../commands/ping.js";
import { setupTicketCommand } from "../commands/setupTicket.js";
import { createTicket } from "../handlers/ticketHandler.js";
import { rankingCommand } from "../commands/ranking.js";
import { handleRankingResetButton, rankingResetCommand } from "../commands/rankingReset.js";
import { setupRulesCommand } from "../commands/setupRules.js";
import { sendTicketCommand } from "../commands/sendTicket.js";
import { sendPropostaCommand } from "../commands/sendProposta.js";
import { setupPropostaCommand } from "../commands/setupProposta.js";
import { handlePropostaButton, handlePropostaModal } from "../handlers/propostaHandler.js";
import {
  handleSuggestionVoteButton,
  isSuggestionVoteCustomId,
} from "../handlers/suggestionVoteHandler.js";
import {
  handleSuggestionResetButton,
  isSuggestionResetCustomId,
  sugestoesCommand,
} from "../commands/sugestoes.js";
import {
  handleServiceAssignmentButton,
  handleServiceAreaSelect,
  handleServiceRoutePageButton,
  isServiceAssignmentButtonCustomId,
  isServiceAreaSelectCustomId,
  isServiceRoutePageButtonCustomId,
} from "../handlers/serviceAssignmentHandler.js";
import {
  handleDenunciaConfirmationButton,
  isDenunciaConfirmationCustomId,
  requestDenunciaConfirmation,
} from "../handlers/denunciaConfirmationHandler.js";
import {
  handleDenunciaEvidenceFinalizeButton,
  isDenunciaEvidenceFinalizeCustomId,
} from "../handlers/denunciaEvidenceHandler.js";
import { handleServiceNotificationButton } from "../handlers/serviceNotificationHandler.js";
import {
  handleServiceAddPlayerButton,
  handleServiceAddPlayerSelect,
  isServiceAddPlayerButtonCustomId,
  isServiceAddPlayerSelectCustomId,
} from "../handlers/serviceParticipantHandler.js";

const commands = new Collection<string, any>();

commands.set(pingCommand.data.name, pingCommand);
commands.set(setupTicketCommand.data.name, setupTicketCommand);
commands.set(rankingCommand.data.name, rankingCommand);
commands.set(rankingResetCommand.data.name, rankingResetCommand);
commands.set(setupRulesCommand.data.name, setupRulesCommand);
commands.set(sendTicketCommand.data.name, sendTicketCommand);
commands.set(sendPropostaCommand.data.name, sendPropostaCommand);
commands.set(setupPropostaCommand.data.name, setupPropostaCommand);
commands.set(sugestoesCommand.data.name, sugestoesCommand);

// ==========================================
// MODAL - SUPORTE
// ==========================================

function createSupportModal() {
  const modal = new ModalBuilder()
    .setCustomId("ticket_modal_suporte")
    .setTitle("Solicitação de Suporte");

  const subjectInput = new TextInputBuilder()
    .setCustomId("support_subject")
    .setLabel("Assunto")
    .setPlaceholder("Qual é o problema?")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const descriptionInput = new TextInputBuilder()
    .setCustomId("support_description")
    .setLabel("Descrição do problema")
    .setPlaceholder("Explique detalhadamente o problema...")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1000);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(subjectInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(descriptionInput)
  );

  return modal;
}

// ==========================================
// MODAL - DENÚNCIA
// ==========================================

export function createDenunciaModal() {
  const modal = new ModalBuilder()
    .setCustomId("ticket_modal_denuncia")
    .setTitle("Nova Denúncia");

  const involvedInput = new TextInputBuilder()
    .setCustomId("denuncia_involved")
    .setLabel("ID/nome dos envolvidos")
    .setPlaceholder("Informe os IDs ou nomes dos envolvidos")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(200);

  const occurredAtInput = new TextInputBuilder()
    .setCustomId("denuncia_occurred_at")
    .setLabel("Data e horário aproximados")
    .setPlaceholder("Ex.: 10/09/2026 por volta das 22h")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const descriptionInput = new TextInputBuilder()
    .setCustomId("denuncia_description")
    .setLabel("Descrição clara do ocorrido")
    .setPlaceholder("Explique claramente o que aconteceu")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(2000);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(involvedInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(occurredAtInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(descriptionInput)
  );

  return modal;
}

// ==========================================
// MODAL - BUGS
// ==========================================

function createBugsModal() {
  const modal = new ModalBuilder()
    .setCustomId("ticket_modal_bugs")
    .setTitle("Reportar Bug");

  const titleInput = new TextInputBuilder()
    .setCustomId("bugs_title")
    .setLabel("Título do bug")
    .setPlaceholder("Ex: Veículo desaparece ao sair da garagem")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const descriptionInput = new TextInputBuilder()
    .setCustomId("bugs_description")
    .setLabel("Descrição do problema")
    .setPlaceholder("Explique detalhadamente o que aconteceu...")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1500);

  const locationInput = new TextInputBuilder()
    .setCustomId("bugs_location")
    .setLabel("Onde aconteceu?")
    .setPlaceholder("Ex: Garagem, hospital, cidade, interior...")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(200);

  const stepsInput = new TextInputBuilder()
    .setCustomId("bugs_steps")
    .setLabel("Como reproduzir?")
    .setPlaceholder("Explique os passos para reproduzir o problema...")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1000);

  const evidenceInput = new TextInputBuilder()
    .setCustomId("bugs_evidence")
    .setLabel("Evidências")
    .setPlaceholder("Links de vídeos, imagens ou outras evidências...")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(1000);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(titleInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(descriptionInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(locationInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(stepsInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(evidenceInput)
  );

  return modal;
}


// ==========================================
// MODAL - EVENTOS
// ==========================================

function createEventosModal() {
  const modal = new ModalBuilder()
    .setCustomId("ticket_modal_eventos")
    .setTitle("Solicitação de Evento");

  const nameInput = new TextInputBuilder()
    .setCustomId("eventos_name")
    .setLabel("Nome do evento")
    .setPlaceholder("Ex: Campeonato de Corrida")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const typeInput = new TextInputBuilder()
    .setCustomId("eventos_type")
    .setLabel("Tipo de evento")
    .setPlaceholder("Ex: Corrida, festa, competição...")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const descriptionInput = new TextInputBuilder()
    .setCustomId("eventos_description")
    .setLabel("Descrição do evento")
    .setPlaceholder("Explique como será o evento e o que você pretende realizar...")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1500);

  const dateInput = new TextInputBuilder()
    .setCustomId("eventos_date")
    .setLabel("Data / período")
    .setPlaceholder("Ex: 30/08 às 20h")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const additionalInput = new TextInputBuilder()
    .setCustomId("eventos_additional")
    .setLabel("Informações adicionais")
    .setPlaceholder("Links, observações ou outras informações...")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(1000);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(nameInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(typeInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(descriptionInput),

    new ActionRowBuilder<TextInputBuilder>()
          .addComponents(dateInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(additionalInput)
  );

  return modal;
}


// ==========================================
// MODAL - CREATORS
// ==========================================

function createCreatorsModal() {
  const modal = new ModalBuilder()
    .setCustomId("ticket_modal_creators")
    .setTitle("Atendimento de Creator");

  const subjectInput = new TextInputBuilder()
    .setCustomId("creators_subject")
    .setLabel("Assunto")
    .setPlaceholder("Ex: Parceria, divulgação, criação de conteúdo...")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const descriptionInput = new TextInputBuilder()
    .setCustomId("creators_description")
    .setLabel("Descreva sua solicitação")
    .setPlaceholder(
      "Explique detalhadamente o que você deseja tratar com a equipe..."
    )
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1500);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(subjectInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(descriptionInput)
  );

  return modal;
}


// ==========================================
// MODAL - LORE
// ==========================================

function createLoreModal() {
  const modal = new ModalBuilder()
    .setCustomId("ticket_modal_lore")
    .setTitle("Atendimento de Lore");

  const subjectInput = new TextInputBuilder()
    .setCustomId("lore_subject")
    .setLabel("Assunto")
    .setPlaceholder("Ex: Personagem, história, facção, evento de Lore...")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const descriptionInput = new TextInputBuilder()
    .setCustomId("lore_description")
    .setLabel("Descreva sua solicitação")
    .setPlaceholder(
      "Explique detalhadamente o que deseja tratar sobre a Lore..."
    )
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1500);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(subjectInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(descriptionInput)
  );

  return modal;
}


// ==========================================
// MODAL - FINANCEIRO
// ==========================================

function createFinanceiroModal() {
  const modal = new ModalBuilder()
    .setCustomId("ticket_modal_financeiro")
    .setTitle("Atendimento Financeiro");

  const subjectInput = new TextInputBuilder()
    .setCustomId("financeiro_subject")
    .setLabel("Assunto")
    .setPlaceholder(
      "Ex: Pagamento, cobrança, problema financeiro..."
    )
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const descriptionInput = new TextInputBuilder()
    .setCustomId("financeiro_description")
    .setLabel("Descreva sua solicitação")
    .setPlaceholder(
      "Explique detalhadamente o que aconteceu ou o que precisa..."
    )
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1500);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(subjectInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(descriptionInput)
  );

  return modal;
}


// ==========================================
// MODAL - DOAÇÕES
// ==========================================

function createDoacoesModal() {
  const modal = new ModalBuilder()
    .setCustomId("ticket_modal_doacoes")
    .setTitle("Doações");

  const subjectInput = new TextInputBuilder()
    .setCustomId("doacoes_subject")
    .setLabel("Assunto")
    .setPlaceholder("Sobre qual assunto deseja falar?")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const descriptionInput = new TextInputBuilder()
    .setCustomId("doacoes_description")
    .setLabel("Descrição")
    .setPlaceholder("Explique detalhadamente sua solicitação...")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1500);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(subjectInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(descriptionInput)
  );

  return modal;
}

// ==========================================
// MODAL - ILEGAL
// ==========================================

export function createIlegalModal() {
  const modal = new ModalBuilder()
    .setCustomId("ticket_modal_ilegal")
    .setTitle("Atendimento Ilegal");

  const subjectInput = new TextInputBuilder()
    .setCustomId("ilegal_subject")
    .setLabel("Assunto")
    .setPlaceholder("Sobre qual assunto deseja falar?")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const descriptionInput = new TextInputBuilder()
    .setCustomId("ilegal_description")
    .setLabel("Descrição")
    .setPlaceholder("Explique detalhadamente sua solicitação...")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1500);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(subjectInput),
    new ActionRowBuilder<TextInputBuilder>().addComponents(descriptionInput),
  );

  return modal;
}

type NewTicketType = "fraternidade" | "universidade" | "parcerias";

const NEW_TICKET_MODAL_CONTENT: Readonly<Record<NewTicketType, {
  title: string;
  subjectPlaceholder: string;
  descriptionPlaceholder: string;
}>> = {
  fraternidade: {
    title: "Atendimento — Fraternidade",
    subjectPlaceholder: "Ex.: Trazer minha fraternidade para Ashland",
    descriptionPlaceholder: "Ex.: Tenho fraternidade com 12 integrantes e gostaria de saber como oficializá-la na universidade.",
  },
  universidade: {
    title: "Atendimento — Universidade",
    subjectPlaceholder: "Ex.: Interesse em ingressar como professor",
    descriptionPlaceholder: "Ex.: Gostaria de lecionar Direito na universidade e saber os requisitos para me candidatar.",
  },
  parcerias: {
    title: "Atendimento — Parcerias",
    subjectPlaceholder: "Ex.: Parceria com loja de roupas personalizadas",
    descriptionPlaceholder: "Ex.: Tenho uma loja de roupas e cabelos para FiveM e gostaria de propor uma parceria com Ashland.",
  },
};

export function createNewTicketModal(type: NewTicketType) {
  const content = NEW_TICKET_MODAL_CONTENT[type];
  const modal = new ModalBuilder()
    .setCustomId(`ticket_modal_${type}`)
    .setTitle(content.title);

  const subjectInput = new TextInputBuilder()
    .setCustomId(`${type}_subject`)
    .setLabel("Qual o assunto do seu atendimento?")
    .setPlaceholder(content.subjectPlaceholder)
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const descriptionInput = new TextInputBuilder()
    .setCustomId(`${type}_description`)
    .setLabel("Descreva sua solicitação")
    .setPlaceholder(content.descriptionPlaceholder)
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1500);

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(subjectInput),
    new ActionRowBuilder<TextInputBuilder>().addComponents(descriptionInput),
  );
  return modal;
}

// ==========================================
// HANDLE INTERACTION
// ==========================================

export async function handleInteraction(interaction: Interaction) {
  try {
    await handleInteractionSafely(interaction);
  } catch (error) {
    console.error("Erro não tratado ao processar interação:", error);

    if (!interaction.isRepliable()) {
      return;
    }

    try {
      if (interaction.deferred) {
        await interaction.editReply({
          content: "❌ Ocorreu um erro ao processar sua solicitação. Tente novamente.",
        });
      } else if (interaction.replied) {
        await interaction.followUp({
          content: "❌ Ocorreu um erro ao processar sua solicitação. Tente novamente.",
          ephemeral: true,
        });
      } else {
        await interaction.reply({
          content: "❌ Ocorreu um erro ao processar sua solicitação. Tente novamente.",
          ephemeral: true,
        });
      }
    } catch (responseError) {
      console.error("Não foi possível enviar a resposta de erro da interação:", responseError);
    }
  }
}

async function handleInteractionSafely(interaction: Interaction) {

  if (
    interaction.isUserSelectMenu?.() &&
    isServiceAddPlayerSelectCustomId(interaction.customId)
  ) {
    await handleServiceAddPlayerSelect(interaction);
    return;
  }

  if (
    interaction.isStringSelectMenu() &&
    isServiceAreaSelectCustomId(interaction.customId)
  ) {
    await handleServiceAreaSelect(interaction);
    return;
  }

  // ========================================
  // SELECT MENU
  // ========================================

  if (interaction.isStringSelectMenu()) {
    

    if (interaction.customId === "ticket_type") {
    

      const type = interaction.values[0];

      console.log(`🎫 Tipo selecionado: ${type}`);

      if (type === "suporte") {
        await interaction.showModal(createSupportModal());
        return;
      }

      if (type === "denuncia") {
        await interaction.showModal(createDenunciaModal());
        return;
      }

  if (type === "bugs") {
  await interaction.showModal(createBugsModal());
  return;
}

if (type === "eventos") {
  await interaction.showModal(createEventosModal());
  return;
}

if (type === "creators") {
  await interaction.showModal(createCreatorsModal());
  return;
}

if (type === "lore") {
  await interaction.showModal(createLoreModal());
  return;
}

if (type === "financeiro") {
  await interaction.showModal(createFinanceiroModal());
  return;
}

if (type === "doacoes") {
  await interaction.showModal(createDoacoesModal());
  return;
}

if (type === "ilegal") {
  await interaction.showModal(createIlegalModal());
  return;
}

if (type === "fraternidade" || type === "universidade" || type === "parcerias") {
  await interaction.showModal(createNewTicketModal(type));
  return;
}

      await interaction.reply({
        content:
          "⚠️ Este tipo de atendimento ainda está sendo configurado.",
        ephemeral: true,
      });

      return;
    }
  }

  // ========================================
  // MODAIS
  // ========================================

  if (interaction.isModalSubmit()) {

  if (interaction.customId === "proposta_modal") {
    await handlePropostaModal(interaction);
    return;
  }

  // --------------------------------------
  // SUPORTE
  // --------------------------------------

  if (interaction.customId === "ticket_modal_suporte") {

      const subject =
        interaction.fields.getTextInputValue("support_subject");

      const description =
        interaction.fields.getTextInputValue("support_description");

      await createTicket(
        interaction,
        "suporte",
        {
          subject,
          description,
        }
      );

      return;
    }

    // --------------------------------------
    // DENÚNCIA
    // --------------------------------------

    if (interaction.customId === "ticket_modal_denuncia") {

      const involved =
        interaction.fields.getTextInputValue("denuncia_involved");

      const occurredAt =
        interaction.fields.getTextInputValue("denuncia_occurred_at");

      const description =
        interaction.fields.getTextInputValue("denuncia_description");

      await requestDenunciaConfirmation(
        interaction,
        {
          involved,
          occurredAt,
          description,
        }
      );

      return;
    }

// --------------------------------------
// BUGS
// --------------------------------------

if (interaction.customId === "ticket_modal_bugs") {

  const title =
    interaction.fields.getTextInputValue("bugs_title");

  const description =
    interaction.fields.getTextInputValue("bugs_description");

  const location =
    interaction.fields.getTextInputValue("bugs_location");

  const steps =
    interaction.fields.getTextInputValue("bugs_steps");

  const evidence =
    interaction.fields.getTextInputValue("bugs_evidence");

  await createTicket(
    interaction,
    "bugs",
    {
      subject: title,
      description,
      location,
      steps,
      evidence,
    }
  );

  return;
}

// --------------------------------------
// EVENTOS
// --------------------------------------

if (interaction.customId === "ticket_modal_eventos") {

  const name =
    interaction.fields.getTextInputValue("eventos_name");

  const eventType =
    interaction.fields.getTextInputValue("eventos_type");

  const description =
    interaction.fields.getTextInputValue("eventos_description");

  const date =
    interaction.fields.getTextInputValue("eventos_date");

  const additional =
    interaction.fields.getTextInputValue("eventos_additional");

  await createTicket(
    interaction,
    "eventos",
    {
      subject: name,
      reason: eventType,
      description,
      date,
      evidence: additional,
    }
  );

  return;
}

// --------------------------------------
// CREATORS
// --------------------------------------

if (interaction.customId === "ticket_modal_creators") {

  const subject =
    interaction.fields.getTextInputValue("creators_subject");

  const description =
    interaction.fields.getTextInputValue("creators_description");

  await createTicket(
    interaction,
    "creators",
    {
      subject,
      description,
    }
  );

  return;
}


// --------------------------------------
// LORE
// --------------------------------------

if (interaction.customId === "ticket_modal_lore") {

  const subject =
    interaction.fields.getTextInputValue("lore_subject");

  const description =
    interaction.fields.getTextInputValue("lore_description");

  await createTicket(
    interaction,
    "lore",
    {
      subject,
      description,
    }
  );

  return;
}


// --------------------------------------
// FINANCEIRO
// --------------------------------------

if (interaction.customId === "ticket_modal_financeiro") {

  const subject =
    interaction.fields.getTextInputValue("financeiro_subject");

  const description =
    interaction.fields.getTextInputValue("financeiro_description");

  await createTicket(
    interaction,
    "financeiro",
    {
      subject,
      description,
    }
  );

  return;
}


// --------------------------------------
// DOAÇÕES
// --------------------------------------

if (interaction.customId === "ticket_modal_doacoes") {

  const subject =
    interaction.fields.getTextInputValue("doacoes_subject");

  const description =
    interaction.fields.getTextInputValue("doacoes_description");

  await createTicket(
    interaction,
    "doacoes",
    {
      subject,
      description,
    }
  );

  return;
}

// --------------------------------------
// ILEGAL
// --------------------------------------

if (interaction.customId === "ticket_modal_ilegal") {
  const subject = interaction.fields.getTextInputValue("ilegal_subject");
  const description = interaction.fields.getTextInputValue("ilegal_description");

  await createTicket(
    interaction,
    "ilegal",
    {
      subject,
      description,
    },
  );

  return;
}

for (const type of ["fraternidade", "universidade", "parcerias"] as const) {
  if (interaction.customId === `ticket_modal_${type}`) {
    const subject = interaction.fields.getTextInputValue(`${type}_subject`);
    const description = interaction.fields.getTextInputValue(`${type}_description`);
    await createTicket(interaction, type, { subject, description });
    return;
  }
}
  }

  // ========================================
  // BOTÕES
  // ========================================

  if (interaction.isButton()) {

    if (isServiceRoutePageButtonCustomId(interaction.customId)) {
      await handleServiceRoutePageButton(interaction);
      return;
    }

    if (isServiceAddPlayerButtonCustomId(interaction.customId)) {
      await handleServiceAddPlayerButton(interaction);
      return;
    }

    if (interaction.customId === "ticket_notify") {
      await handleServiceNotificationButton(interaction, "ticket");
      return;
    }

    if (interaction.customId === "proposta_notify") {
      await handleServiceNotificationButton(interaction, "proposal");
      return;
    }

    if (isDenunciaEvidenceFinalizeCustomId(interaction.customId)) {
      await handleDenunciaEvidenceFinalizeButton(interaction);
      return;
    }

    if (isDenunciaConfirmationCustomId(interaction.customId)) {
      await handleDenunciaConfirmationButton(interaction);
      return;
    }

    if (isServiceAssignmentButtonCustomId(interaction.customId)) {
      await handleServiceAssignmentButton(interaction);
      return;
    }

    if (isSuggestionResetCustomId(interaction.customId)) {
      await handleSuggestionResetButton(interaction);
      return;
    }

    if (isSuggestionVoteCustomId(interaction.customId)) {
      await handleSuggestionVoteButton(interaction);
      return;
    }

    if (interaction.customId === "proposta_open" || interaction.customId === "proposta_close") {
      await handlePropostaButton(interaction);
      return;
    }

    if (interaction.customId.startsWith("ranking_reset_")) {
      await handleRankingResetButton(interaction);
      return;
    }

    console.log(`🔘 Botão clicado: ${interaction.customId}`);

    // ======================================
    // FECHAR TICKET
    // ======================================

    if (interaction.customId === "ticket_close") {
      await requestCloseTicket(interaction);
      return;
    }

    if (interaction.customId === "ticket_close_confirm") {
      await confirmCloseTicket(interaction);
      return;
    }

    if (interaction.customId === "ticket_close_cancel") {
      await cancelCloseTicket(interaction);
      return;
    }

    // ======================================
    // CRIAR TICKET ANTIGO
    // ======================================

    if (interaction.customId === "ticket_create") {

      const modal = new ModalBuilder()
        .setCustomId("ticket_modal")
        .setTitle("Abrir Ticket");

      const reasonInput = new TextInputBuilder()
        .setCustomId("ticket_reason")
        .setLabel("Motivo do atendimento")
        .setPlaceholder(
          "Explique brevemente o motivo do seu ticket..."
        )
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMinLength(5)
        .setMaxLength(1000);

      const row =
        new ActionRowBuilder<TextInputBuilder>()
          .addComponents(reasonInput);

      modal.addComponents(row);

      await interaction.showModal(modal);

      return;
    }
  }

  // ========================================
  // SLASH COMMANDS
  // ========================================

  if (interaction.isChatInputCommand()) {

    const command =
      commands.get(interaction.commandName);

    if (!command) {
      return;
    }

    await command.execute(interaction);

    return;
  }
}
