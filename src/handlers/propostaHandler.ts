import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  GuildMember,
  ModalBuilder,
  ModalSubmitInteraction,
  PermissionFlagsBits,
  TextChannel,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import { requestCloseTicket } from "./closeTicket.js";
import { splitLongEmbedFields } from "../utils/discordEmbed.js";
import { canManageTickets } from "../utils/staff.js";

function getStaffRoleIds(): string[] {
  return process.env.ADMIN_ROLE_IDS?.split(",").map((id) => id.trim()).filter(Boolean) ?? [];
}

function sanitizeChannelName(value: string): string {
  const sanitized = value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9-_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return sanitized.slice(0, 60) || "responsavel";
}

export function createPropostaModal() {
  const responsibleInput = new TextInputBuilder()
    .setCustomId("proposta_responsavel")
    .setLabel("Nome do responsável")
    .setPlaceholder("Nome do responsável pela proposta")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);
  const descriptionInput = new TextInputBuilder()
    .setCustomId("proposta_descricao")
    .setLabel("Descrição da proposta")
    .setPlaceholder("Ex.: estabelecimento, motoclube, etc.")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(2000);

  return new ModalBuilder()
    .setCustomId("proposta_modal")
    .setTitle("Fazer Proposta")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(responsibleInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(descriptionInput),
    );
}

export async function handlePropostaButton(interaction: ButtonInteraction) {
  if (interaction.customId === "proposta_open") {
    await interaction.showModal(createPropostaModal());
    return;
  }

  if (interaction.customId === "proposta_close") {
    if (!canManageTickets(interaction.member as GuildMember)) {
      await interaction.reply({ content: "❌ Você não possui permissão para fechar esta proposta.", ephemeral: true });
      return;
    }

    await requestCloseTicket(interaction);
  }
}

export async function handlePropostaModal(interaction: ModalSubmitInteraction) {
  if (!interaction.guild) return;

  const responsibleName = interaction.fields.getTextInputValue("proposta_responsavel").trim();
  const description = interaction.fields.getTextInputValue("proposta_descricao").trim();
  const categoryId = process.env.PROPOSTA_CATEGORY_ID;
  const staffRoleIds = getStaffRoleIds();

  await interaction.deferReply({ ephemeral: true });

  if (!categoryId) {
    await interaction.editReply({ content: "❌ PROPOSTA_CATEGORY_ID não foi configurada no arquivo .env." });
    return;
  }

  if (!staffRoleIds.length) {
    await interaction.editReply({ content: "❌ Nenhum cargo da Staff foi configurado." });
    return;
  }

  const category = await interaction.guild.channels.fetch(categoryId).catch(() => null);

  if (!category || category.type !== ChannelType.GuildCategory) {
    await interaction.editReply({ content: "❌ A categoria configurada em PROPOSTA_CATEGORY_ID não existe ou não é uma categoria válida." });
    return;
  }

  const member = interaction.member as GuildMember;
  const channelName = `proposta-${sanitizeChannelName(responsibleName)}-${member.id}`;
  const existingChannel = interaction.guild.channels.cache.find((channel) => channel.type === ChannelType.GuildText && channel.name === channelName);

  if (existingChannel) {
    await interaction.editReply({ content: `❌ Você já possui uma proposta aberta: ${existingChannel}` });
    return;
  }

  const permissionOverwrites = [
    { id: interaction.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: interaction.client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels] },
    { id: member.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
    ...staffRoleIds.map((roleId) => ({ id: roleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] })),
  ];

  try {
    const channel = await interaction.guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: category.id,
      permissionOverwrites,
    });

    const proposalEmbed = new EmbedBuilder()
      .setTitle("Nova Proposta")
      .addFields(
        { name: "Nome do responsável", value: responsibleName, inline: false },
        { name: "Descrição da proposta", value: description, inline: false },
        { name: "Status", value: "Em análise", inline: false },
      )
      .setColor(0x8B0000)
      .setFooter({ text: "Ashland Roleplay • Todos os direitos reservados" })
      .setTimestamp();
    const closeButton = new ButtonBuilder()
      .setCustomId("proposta_close")
      .setLabel("Fechar Proposta")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger);

    await channel.send({
      content: `${member}`,
      embeds: [splitLongEmbedFields(proposalEmbed)],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(closeButton)],
    });

    await interaction.editReply({ content: `✅ Sua proposta foi criada: ${channel}` });
  } catch (error) {
    console.error("Não foi possível criar a proposta:", error);
    await interaction.editReply({ content: "❌ Ocorreu um erro ao criar sua proposta. Verifique as permissões do bot e a configuração da categoria." });
  }
}
