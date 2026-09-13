import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  ModalSubmitInteraction,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  GuildMember,
  TextChannel,
} from "discord.js";

import { startAllowlistQuestionnaire } from "./allowlistQuiz.js";
import { allowlistStore } from "../data/allowlistStore.js";
import { requestCloseAllowlist } from "./closeTicket.js";
import { splitLongEmbedFields } from "../utils/discordEmbed.js";
import { hasConfiguredStaffRole } from "../utils/staff.js";
import {
  buildAllowlistPermissionOverwrites,
  getConfiguredAllowlistViewRoleIds,
} from "../utils/allowlistVisibility.js";
import {
  applyAllowlistApprovalRoles,
  cleanupAllowlistInProgressRole,
  tryEnsureAllowlistInProgressRole,
} from "../utils/allowlistRoles.js";

const MIN_HISTORY_CHARACTERS = 500;

// ============================================================
// DADOS TEMPORÁRIOS DAS RECUSAS
// ============================================================


// ============================================================
// VERIFICAR STAFF
// ============================================================

function isStaffMember(member: GuildMember): boolean {

  return hasConfiguredStaffRole(member);
}


// ============================================================
// CRIAR MODAL DA ALLOWLIST
// ============================================================

export function createAllowlistModal() {

  const modal =
    new ModalBuilder()
      .setCustomId("allowlist_modal")
      .setTitle("📋 Solicitação de Allowlist");


  // ------------------------------------------------------------
  // NOME DO PERSONAGEM
  // ------------------------------------------------------------

  const characterNameInput =
    new TextInputBuilder()
      .setCustomId("allowlist_character_name")
      .setLabel("Nome do personagem")
      .setPlaceholder("Digite o nome do seu personagem")
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(50);


  // ------------------------------------------------------------
  // IDADE DO PERSONAGEM
  // ------------------------------------------------------------

  const ageInput =
    new TextInputBuilder()
      .setCustomId("allowlist_age")
      .setLabel("Idade do personagem")
      .setPlaceholder("Digite a idade do seu personagem")
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(3);


  // ------------------------------------------------------------
  // HISTÓRIA
  // ------------------------------------------------------------

  const historyInput =
    new TextInputBuilder()
      .setCustomId("allowlist_history")
      .setLabel("História do personagem")
      .setPlaceholder(
        "Conte a história do seu personagem. (mín. 15 linhas)"
      )
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(true)
      .setMinLength(MIN_HISTORY_CHARACTERS)
      .setMaxLength(4000);


  modal.addComponents(

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(characterNameInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(ageInput),

    new ActionRowBuilder<TextInputBuilder>()
      .addComponents(historyInput)

  );

  return modal;
}


// ============================================================
// BOTÃO — ABRIR ALLOWLIST
// ============================================================

export async function handleAllowlistButton(
  interaction: ButtonInteraction
) {

  // ==========================================================
  // APROVAR / RECUSAR
  // ==========================================================

  if (
    interaction.customId.startsWith("allowlist_approve_") ||
    interaction.customId.startsWith("allowlist_reject_")
  ) {

    // --------------------------------------------------------
    // VERIFICAR SERVIDOR
    // --------------------------------------------------------

    if (!interaction.guild) {

      await interaction.reply({
        content:
          "❌ Esta ação só pode ser utilizada dentro do servidor.",
        ephemeral: true,
      });

      return;
    }


    // --------------------------------------------------------
    // VERIFICAR STAFF
    // --------------------------------------------------------

    const member =
      interaction.member as GuildMember;

    if (!isStaffMember(member)) {

      await interaction.reply({
        content:
          "❌ Você não possui permissão para analisar Allowlists.",
        ephemeral: true,
      });

      return;
    }


    // --------------------------------------------------------
    // IDENTIFICAR AÇÃO
    // --------------------------------------------------------

    const isApproval =
      interaction.customId.startsWith(
        "allowlist_approve_"
      );

    const isRejection =
      interaction.customId.startsWith(
        "allowlist_reject_"
      );


    // --------------------------------------------------------
    // EXTRAIR USER ID E TICKET ID
    // --------------------------------------------------------

    const prefix =
      isApproval
        ? "allowlist_approve_"
        : "allowlist_reject_";

    const data =
      interaction.customId.slice(
        prefix.length
      );

    const separatorIndex =
      data.indexOf("_");

    if (separatorIndex === -1) {

      await interaction.reply({
        content:
          "❌ Não foi possível identificar a candidatura.",
        ephemeral: true,
      });

      return;
    }


    const userId =
      data.slice(0, separatorIndex);

    const ticketChannelId =
      data.slice(separatorIndex + 1);


    console.log("========================================");
    console.log("📋 ANÁLISE DE ALLOWLIST");
    console.log("👤 Usuário:", userId);
    console.log("🎫 Ticket:", ticketChannelId);
    console.log(
      "Ação:",
      isApproval ? "APROVAR" : "RECUSAR"
    );
    console.log("👮 Staff:", member.user.tag);
    console.log("========================================");


    // ========================================================
// RECUSAR — ABRIR MODAL
// ========================================================

if (isRejection) {

  console.log("========================================");
  console.log("📝 Abrindo modal de recusa");
  console.log("👤 Usuário:", userId);
  console.log("🎫 Ticket:", ticketChannelId);

  // --------------------------------------------------------
  // IDENTIFICAR CANAL E MENSAGEM DA ANÁLISE
  // --------------------------------------------------------

  const reviewChannelId =
    interaction.message.channelId;

  const messageId =
    interaction.message.id;

  console.log(
    "📢 Canal de análise:",
    reviewChannelId
  );

  console.log(
    "💬 Mensagem:",
    messageId
  );

  // --------------------------------------------------------
  // CRIAR MODAL
  // --------------------------------------------------------

  const modal =
    new ModalBuilder()
      .setCustomId(
        `allowlist_reject_modal_${userId}_${ticketChannelId}`
      )
      .setTitle("❌ Recusar Allowlist");

  const reasonInput =
    new TextInputBuilder()
      .setCustomId("allowlist_rejection_reason")
      .setLabel("Motivo da reprovação")
      .setPlaceholder(
        "Explique o motivo da reprovação..."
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


    // ========================================================
    // APROVAR ALLOWLIST
    // ========================================================

    if (isApproval) {

      const interviewRoleId =
        process.env.ALLOWLIST_ENTREVISTA_ROLE_ID;

      const inProgressRoleId =
        process.env.ALLOWLIST_IN_PROGRESS_ROLE_ID;

      const approvedChannelId =
        process.env.ALLOWLIST_APPROVED_CHANNEL_ID;

      const interviewVoiceChannelId =
        process.env.ALLOWLIST_INTERVIEW_VOICE_CHANNEL_ID;


      // ------------------------------------------------------
      // VERIFICAR CONFIGURAÇÃO
      // ------------------------------------------------------

      if (
        !interviewRoleId ||
        !inProgressRoleId ||
        !approvedChannelId ||
        !interviewVoiceChannelId
      ) {

        await interaction.reply({
          content:
            "❌ A configuração da aprovação da Allowlist está incompleta no `.env`.",
          ephemeral: true,
        });

        return;
      }


      // ------------------------------------------------------
      // BUSCAR CANDIDATO
      // ------------------------------------------------------

      let candidate: GuildMember;

      try {

        candidate =
          await interaction.guild.members.fetch(
            userId
          );

      } catch (error) {

        console.error(
          "❌ Não foi possível encontrar o candidato:",
          error
        );

        await interaction.reply({
          content:
            "❌ Não foi possível encontrar o candidato no servidor.",
          ephemeral: true,
        });

        return;
      }


      // ------------------------------------------------------
      // BUSCAR CARGO DE ENTREVISTA
      // ------------------------------------------------------

      const interviewRole =
        interaction.guild.roles.cache.get(
          interviewRoleId
        );

      if (!interviewRole) {

        await interaction.reply({
          content:
            "❌ O cargo de entrevista não foi encontrado.",
          ephemeral: true,
        });

        return;
      }


      // ------------------------------------------------------
      // BUSCAR CANAL DE RESULTADOS
      // ------------------------------------------------------

      const approvedChannel =
        await interaction.guild.channels.fetch(
          approvedChannelId
        );

      if (!approvedChannel) {

        await interaction.reply({
          content:
            "❌ O canal de resultados da Allowlist não foi encontrado.",
          ephemeral: true,
        });

        return;
      }


      if (!(approvedChannel instanceof TextChannel)) {

        await interaction.reply({
          content:
            "❌ O canal de resultados configurado não é um canal de texto.",
          ephemeral: true,
        });

        return;
      }


      // ------------------------------------------------------
      // ATUALIZAR CARGOS DA ETAPA
      // ------------------------------------------------------

      let inProgressRoleRemovalFailed = false;

      try {
        const roleResult = await applyAllowlistApprovalRoles(
          candidate,
          interviewRole.id,
          inProgressRoleId,
        );

        console.log(
          `✅ Cargo de entrevista garantido para ${candidate.user.tag}`
        );

        if (roleResult.inProgressRole === "remove_failed") {
          inProgressRoleRemovalFailed = true;
          console.error(
            `❌ O cargo de Allowlist em andamento não pôde ser removido de ${candidate.user.tag}:`,
            roleResult.removalError,
          );
        } else {
          console.log(
            `✅ Estado de Allowlist em andamento processado para ${candidate.user.tag}: ${roleResult.inProgressRole}`,
          );
        }

      } catch (error) {

        console.error(
          "❌ Erro ao adicionar cargo de entrevista:",
          error
        );

        await interaction.reply({
          content:
            "❌ Não foi possível adicionar o cargo de entrevista ao candidato. Verifique a hierarquia de cargos e as permissões do bot.",
          ephemeral: true,
        });

        return;
      }


      // ------------------------------------------------------
      // EMBED DE APROVAÇÃO
      // ------------------------------------------------------

      const approvedEmbed =
        new EmbedBuilder()
          .setTitle("🎉 Allowlist Aprovada!")
          .setDescription(
            `${candidate}, sua candidatura foi **aprovada pela Staff!**\n\n` +
            `Você foi aprovado na etapa de Allowlist e agora deverá realizar sua **entrevista**.`
          )
          .addFields(

            {
              name: "Candidato",
              value: `${candidate}`,
              inline: false,
            },

            {
              name: "✅ Status",
              value: "Allowlist aprovada",
              inline: true,
            },

            {
              name: "Próxima etapa",
              value: "Entrevista",
              inline: true,
            },

            {
              name: "📢 Instruções",
              value:
                `Entre no canal de voz <#${interviewVoiceChannelId}>.\n\n` +
                `Após entrar, **aguarde um membro da Staff** para prosseguir com sua entrevista.`,
              inline: false,
            },

            {
              name: "⚠️ Importante",
              value:
                "Não é necessário abrir outro ticket. Apenas entre no canal indicado e aguarde a Staff.",
              inline: false,
            }

          )
          .setColor(0x57F287)
          .setFooter({
            text: "Ashland Roleplay • Todos os direitos reservados",
          })
          .setTimestamp();


      // ------------------------------------------------------
      // ENVIAR RESULTADO
      // ------------------------------------------------------

      await approvedChannel.send({
        embeds: [approvedEmbed],
      });


      console.log(
        `✅ Resultado da aprovação enviado para ${candidate.user.tag}`
      );


      // ------------------------------------------------------
      // ATUALIZAR EMBED ORIGINAL
      // ------------------------------------------------------

      await updateAllowlistReviewMessage(
        interaction,
        true,
        userId,
        ticketChannelId
      );

      allowlistStore.markReviewed(ticketChannelId, "approved");

      if (inProgressRoleRemovalFailed) {
        await interaction.followUp({
          content:
            "⚠️ A Allowlist foi aprovada e o cargo de entrevista foi mantido, " +
            "mas não foi possível remover o cargo de Allowlist em andamento. " +
            "Verifique a hierarquia de cargos e as permissões do bot.",
          ephemeral: true,
        }).catch((error) => {
          console.error(
            "❌ Não foi possível informar o staff sobre a falha parcial dos cargos:",
            error,
          );
        });
      }


      return;
    }
  }


  // ==========================================================
// FECHAR ALLOWLIST — SOMENTE CARGOS CONFIGURADOS
// ==========================================================

if (
  interaction.customId ===
  "allowlist_ticket_close"
) {

  // --------------------------------------------------------
  // VERIFICAR SERVIDOR
  // --------------------------------------------------------

  if (!interaction.guild) {

    await interaction.reply({
      content:
        "❌ Esta ação só pode ser utilizada dentro do servidor.",
      ephemeral: true,
    });

    return;
  }


  // --------------------------------------------------------
  // FECHAR ALLOWLIST
  // --------------------------------------------------------

  console.log("========================================");
  console.log("🔒 FECHAMENTO MANUAL DE ALLOWLIST");
  console.log("🎫 Ticket:", interaction.channel?.id);
  console.log("👮 Responsável:", interaction.user.tag);
  console.log("========================================");


  await requestCloseAllowlist(interaction);

  return;
}


  // ==========================================================
  // ABRIR ALLOWLIST
  // ==========================================================

  if (
    interaction.customId ===
    "allowlist_open"
  ) {

    console.log(
      `📋 Allowlist iniciada por ${interaction.user.tag}`
    );


    const modal =
      createAllowlistModal();


    await interaction.showModal(modal);

    return;
  }


  // ==========================================================
  // INICIAR QUESTIONÁRIO
  // ==========================================================

  if (
    interaction.customId ===
    "allowlist_questionnaire_start"
  ) {

    if (
      !interaction.guild ||
      !interaction.channel ||
      !(interaction.channel instanceof TextChannel)
    ) {
      return;
    }


    console.log("========================================");
    console.log("📝 INICIANDO QUESTIONÁRIO");
    console.log("👤 Usuário:", interaction.user.tag);
    console.log("🎫 Canal:", interaction.channel.id);
    console.log(
      "💾 Persistência de Allowlist: SQLite"
    );
    console.log("========================================");


    // --------------------------------------------------------
    // RECUPERAR DADOS
    // --------------------------------------------------------

    const data = allowlistStore.get(interaction.channel.id);


    if (!data) {

      await interaction.reply({
        content:
          "❌ Não foi possível encontrar os dados desta Allowlist.",
        ephemeral: true,
      });

      return;
    }


    // --------------------------------------------------------
    // VERIFICAR DONO
    // --------------------------------------------------------

    if (
      data.userId !==
      interaction.user.id
    ) {

      await interaction.reply({
        content:
          "❌ Apenas o candidato responsável por esta Allowlist pode iniciar o questionário.",
        ephemeral: true,
      });

      return;
    }

    if (!["created", "quiz_running"].includes(data.status)) {
      await interaction.reply({
        content: "❌ Este questionário já foi iniciado.",
        ephemeral: true,
      });

      return;
    }

    // --------------------------------------------------------
    // RESPONDER IMEDIATAMENTE
    // --------------------------------------------------------

    await interaction.deferReply({
      ephemeral: true,
    });


    await interaction.editReply({
      content:
        "✅ **Questionário iniciado!**\n\n" +
        "As perguntas serão enviadas neste canal. Boa sorte!",
    });


    // --------------------------------------------------------
    // INICIAR QUESTIONÁRIO
    // --------------------------------------------------------

    try {

      await startAllowlistQuestionnaire(
        interaction.channel,
        interaction.user
      );

    } catch (error) {

      console.error(
        "❌ Erro ao iniciar questionário:",
        error
      );

    }


    return;
  }
}


// ============================================================
// MODAL — PROCESSAR ALLOWLIST
// ============================================================

export async function handleAllowlistModal(
  interaction: ModalSubmitInteraction
) {
console.log("========================================");
console.log("📨 MODAL RECEBIDO");
console.log("🆔 Custom ID:", interaction.customId);
console.log("👤 Usuário:", interaction.user.tag);
console.log("========================================");

  // ==========================================================
  // MODAL DE RECUSA
  // ==========================================================

  if (
    interaction.customId.startsWith(
      "allowlist_reject_modal_"
    )
  ) {

    await handleAllowlistRejection(
      interaction
    );

    return;
  }


  // ==========================================================
  // MODAL PRINCIPAL DA ALLOWLIST
  // ==========================================================

  if (
    interaction.customId !==
    "allowlist_modal"
  ) {
    return;
  }


  // ----------------------------------------------------------
  // VERIFICAR SERVIDOR
  // ----------------------------------------------------------

  if (!interaction.guild) {

    await interaction.reply({
      content:
        "❌ Esta ação só pode ser utilizada dentro do servidor.",
      ephemeral: true,
    });

    return;
  }


  // ==========================================================
  // PEGAR DADOS
  // ==========================================================

  const characterName =
    interaction.fields.getTextInputValue(
      "allowlist_character_name"
    );


  const age =
    interaction.fields.getTextInputValue(
      "allowlist_age"
    );


  const history =
    interaction.fields.getTextInputValue(
      "allowlist_history"
    );


  // ==========================================================
  // VALIDAR HISTÓRIA
  // ==========================================================

  const historyLength =
    history.trim().length;


  if (
    historyLength <
    MIN_HISTORY_CHARACTERS
  ) {

    await interaction.reply({
      content:
        `❌ **História do personagem muito curta.**\n\n` +
        `Sua história possui **${historyLength} caracteres**.\n` +
        `É necessário escrever pelo menos **${MIN_HISTORY_CHARACTERS} caracteres**.\n\n` +
        `Escreva uma história equivalente a aproximadamente 15 linhas ou mais.`,
      ephemeral: true,
    });

    return;
  }


  // ==========================================================
  // DEFERIR
  // ==========================================================

  await interaction.deferReply({
    ephemeral: true,
  });


  // ==========================================================
  // CONFIGURAÇÃO
  // ==========================================================

  const categoryId =
    process.env.ALLOWLIST_TICKET_CATEGORY_ID;


  if (!categoryId) {

    await interaction.editReply({
      content:
        "❌ A categoria da Allowlist não está configurada no `.env`.",
    });

    return;
  }


  // ==========================================================
  // CARGOS COM VISIBILIDADE DA ALLOWLIST
  // ==========================================================

  const allowlistViewRoleIds = getConfiguredAllowlistViewRoleIds();


  if (
    allowlistViewRoleIds.length !== 3
  ) {

    await interaction.editReply({
      content:
        "❌ Os três cargos com acesso à Allowlist não estão configurados corretamente.",
    });

    return;
  }


  // ==========================================================
  // MEMBRO
  // ==========================================================

  const member =
    interaction.member as GuildMember;


  // ==========================================================
  // NOME DO TICKET
  // ==========================================================

  const username =
    member.user.username
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, "");


  const legacyTicketName = `allowlist-${username}`;
  const ticketName = `${legacyTicketName}-${member.id}`;


  // ==========================================================
  // VERIFICAR TICKET EXISTENTE
  // ==========================================================

  const existingTicket =
    interaction.guild.channels.cache.find(
      channel =>
        channel.type === ChannelType.GuildText &&
        (channel.name === ticketName || channel.name === legacyTicketName)
    );


  if (existingTicket) {

    await interaction.editReply({
      content:
        `❌ Você já possui uma Allowlist aberta: ${existingTicket}`,
    });

    return;
  }


  // ==========================================================
  // PERMISSÕES
  // ==========================================================

  const permissionOverwrites = buildAllowlistPermissionOverwrites({
    everyoneRoleId: interaction.guild.roles.everyone.id,
    botUserId: interaction.client.user.id,
    authorId: member.id,
    viewRoleIds: allowlistViewRoleIds,
  });


  // ==========================================================
  // CRIAR TICKET
  // ==========================================================

  let ticketChannel: TextChannel;


  try {

    ticketChannel =
      await interaction.guild.channels.create({

        name: ticketName,

        type: ChannelType.GuildText,

        parent: categoryId,

        permissionOverwrites,

      }) as TextChannel;

  } catch (error) {

    console.error(
      "❌ Erro ao criar ticket da Allowlist:",
      error
    );

    await interaction.editReply({
      content:
        "❌ Não foi possível criar o ticket da Allowlist.",
    });

    return;
  }


  // ==========================================================
  // SALVAR DADOS
  // ==========================================================

  allowlistStore.create({
    ticketChannelId: ticketChannel.id,
    guildId: interaction.guild.id,
    userId: member.id,
    characterName,
    characterAge: age,
    characterHistory: history,
  });

  let inProgressRoleWarning = "";
  const inProgressRoleId = process.env.ALLOWLIST_IN_PROGRESS_ROLE_ID;

  if (!inProgressRoleId) {
    console.error(
      `❌ ALLOWLIST_IN_PROGRESS_ROLE_ID não está configurado; o cargo não foi aplicado a ${member.user.tag}.`,
    );
    inProgressRoleWarning =
      "\n\n⚠️ O ticket foi criado, mas não foi possível aplicar o cargo de Allowlist em andamento. A equipe foi orientada a verificar a configuração.";
  } else {
    let roleMember: GuildMember | undefined;

    try {
      roleMember = await interaction.guild.members.fetch(member.id);
    } catch (error) {
      console.error(
        `❌ Não foi possível buscar ${member.user.tag} para aplicar o cargo de Allowlist em andamento:`,
        error,
      );
      inProgressRoleWarning =
        "\n\n⚠️ O ticket foi criado, mas não foi possível localizar seu membro para aplicar o cargo de Allowlist em andamento.";
    }

    const roleResult = roleMember
      ? await tryEnsureAllowlistInProgressRole(roleMember, inProgressRoleId)
      : undefined;

    if (roleResult?.status === "add_failed") {
      console.error(
        `❌ Erro ao adicionar o cargo de Allowlist em andamento para ${member.user.tag}:`,
        roleResult.error,
      );
      inProgressRoleWarning =
        "\n\n⚠️ O ticket foi criado, mas não foi possível aplicar o cargo de Allowlist em andamento. Verifique as permissões e a hierarquia do bot.";
    } else if (roleResult) {
      console.log(
        `✅ Cargo de Allowlist em andamento processado para ${member.user.tag}: ${roleResult.status}`,
      );
    }
  }


  console.log("========================================");
  console.log("💾 ALLOWLIST SALVA");
  console.log("📌 Ticket ID:", ticketChannel.id);
  console.log("👤 Usuário:", member.user.tag);
  console.log(
    "📊 Candidatura salva no SQLite"
  );
  console.log("========================================");


  // ==========================================================
  // BOTÃO QUESTIONÁRIO
  // ==========================================================

  const questionnaireButton =
    new ButtonBuilder()
      .setCustomId(
        "allowlist_questionnaire_start"
      )
      .setLabel("Iniciar Questionário")
      .setEmoji("📝")
      .setStyle(ButtonStyle.Success);


  const questionnaireRow =
    new ActionRowBuilder<ButtonBuilder>()
      .addComponents(
        questionnaireButton
      );


  // ==========================================================
  // BOTÃO FECHAR
  // ==========================================================

  const closeButton =
    new ButtonBuilder()
      .setCustomId(
        "allowlist_ticket_close"
      )
      .setLabel("Fechar Ticket")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger);


  const closeRow =
    new ActionRowBuilder<ButtonBuilder>()
      .addComponents(
        closeButton
      );


  // ==========================================================
  // EMBED DO TICKET
  // ==========================================================

  const ticketEmbed =
    new EmbedBuilder()
      .setTitle("Solicitação de Allowlist")
      .setDescription(
        `Sua solicitação foi registrada com sucesso, ${member}.\n\n` +
        `Confira abaixo os dados enviados.`
      )
      .addFields(

        {
          name: "Usuário",
          value: `${member}`,
          inline: true,
        },

        {
          name: "Nome do personagem",
          value: characterName,
          inline: true,
        },

        {
          name: "Idade do personagem",
          value: age,
          inline: true,
        },

        {
          name: "História do personagem",
          value: history,
          inline: false,
        }

      )
      .setColor(0x8B0000)
      .setFooter({
        text: "Ashland Roleplay • Todos os direitos reservados",
      })
      .setTimestamp();


  // ==========================================================
  // PRÓXIMA ETAPA
  // ==========================================================

  const nextStepEmbed =
    new EmbedBuilder()
      .setDescription(

        "━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n" +

        "**__PRÓXIMA ETAPA — QUESTIONÁRIO__**\n\n" +

        "Sua solicitação foi registrada.\n\n" +

        "Antes de iniciar o questionário, certifique-se " +
        "de estar preparado para responder às perguntas " +
        "dentro do tempo determinado.\n\n" +

        "⏱️ Cada pergunta possui um limite de tempo próprio.\n\n" +

        "❗ Caso o tempo se esgote, a pergunta será encerrada " +
        "e o questionário seguirá para a próxima.\n\n" +

        "Clique em **Iniciar Questionário** quando estiver pronto.\n\n" +

        "🔒 O ticket poderá ser fechado pela equipe após " +
        "a conclusão da análise."

      )
      .setColor(0x8B0000);


  // ==========================================================
  // ENVIAR NO TICKET
  // ==========================================================

  await ticketChannel.send({

    content: `${member}`,

    embeds: [
      splitLongEmbedFields(ticketEmbed),
      nextStepEmbed,
    ],

    components: [
      questionnaireRow,
      closeRow,
    ],

  });


  // ==========================================================
  // CONFIRMAR
  // ==========================================================

  await interaction.editReply({

    content:
      `✅ Sua Allowlist foi registrada com sucesso!\n\n` +
      `🎫 Seu ticket foi criado: ${ticketChannel}` +
      inProgressRoleWarning,

  });


  console.log(
    `📋 Allowlist criada: ${member.user.tag} → ${ticketChannel.name}`
  );
}


// ============================================================
// PROCESSAR RECUSA DA ALLOWLIST
// ============================================================

async function handleAllowlistRejection(
  interaction: ModalSubmitInteraction
) {

  // ==========================================================
  // VERIFICAR SERVIDOR
  // ==========================================================

  if (!interaction.guild) {

    await interaction.reply({
      content:
        "❌ Esta ação só pode ser utilizada dentro do servidor.",
      ephemeral: true,
    });

    return;
  }


  // ==========================================================
  // VERIFICAR STAFF
  // ==========================================================

  const member =
    interaction.member as GuildMember;


  if (!isStaffMember(member)) {

    await interaction.reply({
      content:
        "❌ Você não possui permissão para recusar Allowlists.",
      ephemeral: true,
    });

    return;
  }


  // ==========================================================
  // EXTRAIR DADOS DO CUSTOM ID
  // ==========================================================

  const prefix =
  "allowlist_reject_modal_";


if (
  !interaction.customId.startsWith(prefix)
) {
  return;
}


const modalData = interaction.customId.slice(prefix.length).split("_");
const [userId, ticketChannelId] = modalData;


// ==========================================================
// RECUPERAR DADOS TEMPORÁRIOS
// ==========================================================

const rejectionData = ticketChannelId
  ? allowlistStore.get(ticketChannelId)
  : undefined;


if (!rejectionData) {

  console.error(
    "❌ Dados temporários da recusa não encontrados para:",
    userId
  );

  await interaction.reply({
    content:
      "❌ Não foi possível recuperar os dados desta candidatura. Tente novamente.",
    ephemeral: true,
  });

  return;
}


if (rejectionData.userId !== userId || !rejectionData.reviewChannelId || !rejectionData.reviewMessageId) {
  await interaction.reply({ content: "❌ Não foi possível recuperar os dados desta candidatura. Tente novamente.", ephemeral: true });
  return;
}

const reviewChannelId = rejectionData.reviewChannelId;
const messageId = rejectionData.reviewMessageId;

  // ==========================================================
  // PEGAR MOTIVO
  // ==========================================================

  let reason: string;

  try {

    reason =
      interaction.fields
        .getTextInputValue(
          "allowlist_rejection_reason"
        )
        .trim();

  } catch (error) {

    console.error(
      "❌ Não foi possível obter o motivo da recusa:",
      error
    );

    await interaction.reply({
      content:
        "❌ Não foi possível obter o motivo da recusa.",
      ephemeral: true,
    });

    return;
  }


  if (!reason) {

    await interaction.reply({
      content:
        "❌ É necessário informar um motivo para recusar a Allowlist.",
      ephemeral: true,
    });

    return;
  }


  console.log("========================================");
  console.log("❌ RECUSANDO ALLOWLIST");
  console.log("👤 Usuário:", userId);
  console.log("🎫 Ticket:", ticketChannelId);
  console.log("📢 Canal de análise:", reviewChannelId);
  console.log("💬 Mensagem:", messageId);
  console.log("👮 Staff:", member.user.tag);
  console.log("========================================");


  // ==========================================================
  // DEFERIR
  // ==========================================================

  await interaction.deferReply({
    ephemeral: true,
  });


  // ==========================================================
  // BUSCAR CANDIDATO
  // ==========================================================

  let candidate: GuildMember | undefined;


  try {

    candidate =
      await interaction.guild.members.fetch(
        userId
      );

  } catch (error) {

    console.error(
      "⚠️ Candidato não está disponível na guild; a reprovação continuará:",
      error
    );
  }


  // ==========================================================
  // ENVIAR DM
  // ==========================================================

  let dmSent = false;


  if (candidate) try {

    const rejectionDM =
      new EmbedBuilder()
        .setTitle("❌ Allowlist Recusada")
        .setDescription(
          `Olá, ${candidate.user.username}.\n\n` +
          `Sua candidatura para a **Allowlist do Ashland RP** foi analisada pela Staff e infelizmente **não foi aprovada**.`
        )
        .addFields(

          {
            name: "Status",
            value: "Allowlist recusada",
            inline: true,
          },

          {
            name: "Motivo da recusa",
            value: reason,
            inline: false,
          }

        )
        .setColor(0xED4245)
        .setFooter({
          text: "Ashland Roleplay • Todos os direitos reservados",
        })
        .setTimestamp();


    await candidate.send({
      embeds: [rejectionDM],
    });


    dmSent = true;


    console.log(
      `✅ DM de recusa enviada para ${candidate.user.tag}`
    );

  } catch (error) {

    console.error(
      `⚠️ Não foi possível enviar DM para ${candidate.user.tag}:`,
      error
    );

    /*
     * A recusa continua mesmo se a DM falhar.
     */

  }


  // ==========================================================
  // BUSCAR CANAL DE ANÁLISE
  // ==========================================================

  let reviewChannel: TextChannel;


  try {

    const channel =
      await interaction.guild.channels.fetch(
        reviewChannelId
      );


    if (
      !channel ||
      !(channel instanceof TextChannel)
    ) {

      throw new Error(
        "Canal de análise não encontrado ou não é um canal de texto."
      );
    }


    reviewChannel =
      channel;

  } catch (error) {

    console.error(
      "❌ Não foi possível buscar o canal de análise:",
      error
    );


    await interaction.editReply({

      content:
        dmSent
          ? "⚠️ A candidatura foi recusada e a DM foi enviada ao candidato, mas não consegui acessar o canal de análise."
          : "⚠️ A candidatura foi recusada, mas não consegui acessar o canal de análise.",

    });

    return;
  }


  // ==========================================================
  // BUSCAR MENSAGEM ORIGINAL
  // ==========================================================

  let reviewMessage;


  try {

    reviewMessage =
      await reviewChannel.messages.fetch(
        messageId
      );

  } catch (error) {

    console.error(
      "❌ Não foi possível buscar a mensagem original da candidatura:",
      error
    );


    await interaction.editReply({

      content:
        dmSent
          ? "⚠️ A candidatura foi recusada e a DM foi enviada ao candidato, mas não consegui localizar a mensagem da análise."
          : "⚠️ A candidatura foi recusada, mas não consegui localizar a mensagem da análise.",

    });

    return;
  }


  // ==========================================================
  // PEGAR EMBED ORIGINAL
  // ==========================================================

  const originalEmbed =
    reviewMessage.embeds[0];


  if (!originalEmbed) {

    await interaction.editReply({

      content:
        dmSent
          ? "⚠️ A candidatura foi recusada e a DM foi enviada, mas a mensagem original não possui um embed."
          : "⚠️ A candidatura foi recusada, mas a mensagem original não possui um embed.",

    });

    return;
  }


  // ==========================================================
  // CRIAR EMBED ATUALIZADO
  // ==========================================================

  const reviewEmbed =
    EmbedBuilder.from(
      originalEmbed
    );


  const fields =
    reviewEmbed.data.fields ?? [];


  const statusIndex =
    fields.findIndex(
      field =>
        field.name === "🟡 Status" ||
        field.name === "🟢 Status" ||
        field.name === "🔴 Status"
    );


  const statusField = {

    name: "🔴 Status",

    value:
      `Allowlist recusada por ${member.user}.\n\n` +
      `**Motivo:** ${reason}`,

    inline: false,

  };


  if (statusIndex !== -1) {

    reviewEmbed.spliceFields(
      statusIndex,
      1,
      statusField
    );

  } else {

    reviewEmbed.addFields(
      statusField
    );

  }


  // ==========================================================
  // COR
  // ==========================================================

  reviewEmbed.setColor(
    0xED4245
  );


  // ==========================================================
  // BOTÕES DESATIVADOS
  // ==========================================================

  const disabledApprove =
    new ButtonBuilder()
      .setCustomId(
        `allowlist_approve_${userId}_${ticketChannelId}`
      )
      .setLabel("Allowlist Aprovada")
      .setEmoji("✅")
      .setStyle(ButtonStyle.Success)
      .setDisabled(true);


  const disabledReject =
    new ButtonBuilder()
      .setCustomId(
        `allowlist_reject_${userId}_${ticketChannelId}`
      )
      .setLabel("Allowlist Recusada")
      .setEmoji("❌")
      .setStyle(ButtonStyle.Danger)
      .setDisabled(true);


  const row =
    new ActionRowBuilder<ButtonBuilder>()
      .addComponents(
        disabledApprove,
        disabledReject
      );


  // ==========================================================
  // ATUALIZAR MENSAGEM
  // ==========================================================

  try {

    await reviewMessage.edit({

      embeds: [
        reviewEmbed,
      ],

      components: [
        row,
      ],

    });

  } catch (error) {

    console.error(
      "❌ Erro ao atualizar mensagem da candidatura:",
      error
    );


    await interaction.editReply({

      content:
        dmSent
          ? "⚠️ A candidatura foi recusada e a DM foi enviada, mas ocorreu um erro ao atualizar os botões da análise."
          : "⚠️ A candidatura foi recusada, mas ocorreu um erro ao atualizar a mensagem da análise.",

    });

    return;
  }


  // ==========================================================
  // RESPOSTA PARA STAFF
  // ==========================================================

  allowlistStore.markReviewed(ticketChannelId, "rejected");

  const cleanupResult = await cleanupAllowlistInProgressRole(
    interaction.guild,
    rejectionData.userId,
    process.env.ALLOWLIST_IN_PROGRESS_ROLE_ID,
  );
  let roleCleanupWarning = "";

  if (cleanupResult.status === "configuration_missing") {
    console.error(
      "❌ ALLOWLIST_IN_PROGRESS_ROLE_ID não está configurado; a reprovação foi mantida sem remover o cargo.",
    );
    roleCleanupWarning =
      "\n\n⚠️ A reprovação foi salva, mas a configuração do cargo de Allowlist em andamento está ausente.";
  } else if (cleanupResult.status === "member_unavailable") {
    console.warn(
      `⚠️ Candidato ${rejectionData.userId} não está disponível na guild para remover o cargo de andamento.`,
      cleanupResult.error,
    );
    roleCleanupWarning =
      "\n\n⚠️ O candidato não está mais disponível no servidor; a reprovação foi salva normalmente.";
  } else if (cleanupResult.status === "remove_failed") {
    console.error(
      `❌ Falha ao remover o cargo de Allowlist em andamento de ${rejectionData.userId}:`,
      cleanupResult.error,
    );
    roleCleanupWarning =
      "\n\n⚠️ A reprovação foi salva, mas não foi possível remover o cargo de Allowlist em andamento. Verifique as permissões e a hierarquia do bot.";
  }

  const candidateMention = candidate ? `${candidate}` : `<@${rejectionData.userId}>`;

  await interaction.editReply({

    content:
      dmSent
        ? `✅ **__Allowlist recusada com sucesso.__**\n\n *__O motivo da recusa foi enviado por DM para ${candidateMention}.__*${roleCleanupWarning}`
        : `✅ **__Allowlist recusada com sucesso.__**\n\n⚠️ Não foi possível enviar a DM para ${candidateMention}. Verifique se as mensagens diretas do usuário estão habilitadas.${roleCleanupWarning}`,

  });


  console.log(
    `❌ Allowlist de ${candidate?.user.tag ?? rejectionData.userId} recusada por ${member.user.tag}`
  );
}


// ============================================================
// ATUALIZAR MENSAGEM DE ANÁLISE
// ============================================================

async function updateAllowlistReviewMessage(
  interaction: ButtonInteraction,
  isApproval: boolean,
  userId: string,
  ticketChannelId: string
) {

  const originalEmbed =
    interaction.message.embeds[0];


  if (!originalEmbed) {

    await interaction.reply({
      content:
        "❌ Não foi possível encontrar os dados da candidatura.",
      ephemeral: true,
    });

    return;
  }


  // ==========================================================
  // COPIAR EMBED
  // ==========================================================

  const reviewEmbed =
    EmbedBuilder.from(
      originalEmbed
    );


  const fields =
    reviewEmbed.data.fields ?? [];


  const statusIndex =
    fields.findIndex(
      field =>
        field.name === "🟡 Status" ||
        field.name === "🟢 Status" ||
        field.name === "🔴 Status"
    );


  const statusField = {

    name:
      isApproval
        ? "🟢 Status"
        : "🔴 Status",

    value:
      isApproval
        ? `Allowlist aprovada por ${interaction.user}.`
        : `Allowlist recusada por ${interaction.user}.`,

    inline: false,

  };


  if (statusIndex !== -1) {

    reviewEmbed.spliceFields(
      statusIndex,
      1,
      statusField
    );

  } else {

    reviewEmbed.addFields(
      statusField
    );

  }


  // ==========================================================
  // COR
  // ==========================================================

  reviewEmbed.setColor(
    isApproval
      ? 0x57F287
      : 0xED4245
  );


  // ==========================================================
  // BOTÕES DESATIVADOS
  // ==========================================================

  const disabledApprove =
    new ButtonBuilder()
      .setCustomId(
        `allowlist_approve_${userId}_${ticketChannelId}`
      )
      .setLabel("Allowlist Aprovada")
      .setEmoji("✅")
      .setStyle(ButtonStyle.Success)
      .setDisabled(true);


  const disabledReject =
    new ButtonBuilder()
      .setCustomId(
        `allowlist_reject_${userId}_${ticketChannelId}`
      )
      .setLabel("Allowlist Recusada")
      .setEmoji("❌")
      .setStyle(ButtonStyle.Danger)
      .setDisabled(true);


  const row =
    new ActionRowBuilder<ButtonBuilder>()
      .addComponents(
        disabledApprove,
        disabledReject
      );


  // ==========================================================
  // ATUALIZAR
  // ==========================================================

  await interaction.update({

    embeds: [
      reviewEmbed,
    ],

    components: [
      row,
    ],

  });


  console.log(
    isApproval
      ? `✅ Allowlist de ${userId} aprovada.`
      : `❌ Allowlist de ${userId} recusada.`
  );
}
