import assert from "node:assert/strict";
import test from "node:test";
import { PermissionFlagsBits } from "discord.js";
import {
  buildTicketPermissionOverwrites,
  getTicketVisibilityRoleIds,
  INITIAL_TICKET_ROLE_IDS,
  parseGlobalTicketRoleIds,
} from "../dist/utils/ticketVisibility.js";

const RESPONSAVEL_STAFF = "1548496770152271992";
const FOUNDER = "1478758261300789491";
const EQUIPE_ILEGAL = "1547745566291787868";
const RESPONSAVEL_ILEGAL = "1548456025508675697";
const GLOBAL_ROLES = [RESPONSAVEL_STAFF, FOUNDER];

const EXPECTED_VISIBILITY = {
  suporte: [...GLOBAL_ROLES, "1520918376065798326"],
  denuncia: [
    ...GLOBAL_ROLES,
    "1548455499870113882",
    "1542750669520244836",
  ],
  bugs: [...GLOBAL_ROLES, "1520918376065798326"],
  eventos: [
    ...GLOBAL_ROLES,
    "1520917936888352828",
    "1548455576835596348",
    "1544080659386077224",
  ],
  creators: [
    ...GLOBAL_ROLES,
    "1548455771333853407",
    "1547745200942751864",
  ],
  lore: [
    ...GLOBAL_ROLES,
    "1548455429808455740",
    "1542739636898758706",
  ],
  financeiro: [
    ...GLOBAL_ROLES,
    "1548456155028922518",
    "1547745797586554910",
  ],
  doacoes: GLOBAL_ROLES,
  ilegal: [...GLOBAL_ROLES, EQUIPE_ILEGAL, RESPONSAVEL_ILEGAL],
  fraternidade: [...GLOBAL_ROLES, "1521162540825186344"],
  universidade: [...GLOBAL_ROLES, "1547745286481387551"],
  parcerias: GLOBAL_ROLES,
  proposta: [
    ...GLOBAL_ROLES,
    "1547745022290432043",
    "1548455755815063572",
  ],
};

for (const [ticketType, expectedRoleIds] of Object.entries(EXPECTED_VISIBILITY)) {
  test(`${ticketType} soma globals aos cargos específicos sem acesso legado`, () => {
    const roleIds = getTicketVisibilityRoleIds(ticketType, GLOBAL_ROLES);

    assert.deepEqual(roleIds, expectedRoleIds);
    assert.equal(roleIds.includes(RESPONSAVEL_STAFF), true);
    assert.equal(roleIds.includes(FOUNDER), true);
  });
}

test("bugs não recupera cargos globais antigos", () => {
  const oldAdmin = "1520917033393586296";
  const oldCLevel = "1520917936888352828";
  const oldSupervisor = "1520917500000000000";
  const oldModerator = "1520917600000000000";
  const roleIds = getTicketVisibilityRoleIds("bugs", GLOBAL_ROLES);

  for (const oldRoleId of [oldAdmin, oldCLevel, oldSupervisor, oldModerator]) {
    assert.equal(roleIds.includes(oldRoleId), false);
  }
});

test("cargos globais inválidos são removidos e válidos são deduplicados", () => {
  assert.deepEqual(
    parseGlobalTicketRoleIds(
      `invalido, ${RESPONSAVEL_STAFF},,${FOUNDER},${RESPONSAVEL_STAFF},123`,
    ),
    GLOBAL_ROLES,
  );

  assert.deepEqual(
    getTicketVisibilityRoleIds("bugs", [
      RESPONSAVEL_STAFF,
      "id-invalido",
      FOUNDER,
      "1520918376065798326",
    ]),
    EXPECTED_VISIBILITY.bugs,
  );
});

test("assignedRoleId permanece somente a equipe inicial de atendimento", () => {
  assert.deepEqual(INITIAL_TICKET_ROLE_IDS, {
    suporte: "1520918376065798326",
    denuncia: "1542750669520244836",
    bugs: null,
    eventos: "1544080659386077224",
    creators: "1547745200942751864",
    lore: "1542739636898758706",
    financeiro: "1547745797586554910",
    doacoes: null,
    ilegal: EQUIPE_ILEGAL,
    fraternidade: "1521162540825186344",
    universidade: "1547745286481387551",
    parcerias: null,
  });

  for (const globalRoleId of GLOBAL_ROLES) {
    assert.equal(Object.values(INITIAL_TICKET_ROLE_IDS).includes(globalRoleId), false);
  }
  assert.equal(INITIAL_TICKET_ROLE_IDS.eventos, "1544080659386077224");
  assert.equal(INITIAL_TICKET_ROLE_IDS.financeiro, "1547745797586554910");
  assert.equal(INITIAL_TICKET_ROLE_IDS.bugs, null);
  assert.equal(INITIAL_TICKET_ROLE_IDS.doacoes, null);
  assert.equal(INITIAL_TICKET_ROLE_IDS.ilegal, EQUIPE_ILEGAL);
  assert.equal(INITIAL_TICKET_ROLE_IDS.proposta, undefined);
});

test("overwrites bloqueiam @everyone e mantêm bot e autor", () => {
  const [everyone, bot, author] = buildTicketPermissionOverwrites({
    everyoneRoleId: "everyone",
    botUserId: "bot",
    authorId: "author",
    visibilityRoleIds: GLOBAL_ROLES,
  });

  assert.deepEqual(everyone, {
    id: "everyone",
    deny: [PermissionFlagsBits.ViewChannel],
  });
  assert.equal(bot.id, "bot");
  assert.equal(bot.allow.includes(PermissionFlagsBits.ViewChannel), true);
  assert.equal(bot.allow.includes(PermissionFlagsBits.ManageChannels), true);
  assert.equal(author.id, "author");
  assert.equal(author.allow.includes(PermissionFlagsBits.ViewChannel), true);
});

test("Ilegal concede participação aos dois cargos sem permissões administrativas", () => {
  const visibilityRoleIds = getTicketVisibilityRoleIds("ilegal", GLOBAL_ROLES);
  const overwrites = buildTicketPermissionOverwrites({
    everyoneRoleId: "everyone",
    botUserId: "bot",
    authorId: "author",
    visibilityRoleIds,
  });

  assert.deepEqual(
    overwrites.map(({ id }) => id),
    [
      "everyone",
      "bot",
      "author",
      ...GLOBAL_ROLES,
      EQUIPE_ILEGAL,
      RESPONSAVEL_ILEGAL,
    ],
  );
  assert.deepEqual(overwrites[0], {
    id: "everyone",
    deny: [PermissionFlagsBits.ViewChannel],
  });

  for (const roleId of [EQUIPE_ILEGAL, RESPONSAVEL_ILEGAL]) {
    const overwrite = overwrites.find(({ id }) => id === roleId);
    assert.deepEqual(overwrite?.allow, [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
    ]);
    assert.equal(overwrite?.allow.includes(PermissionFlagsBits.ManageChannels), false);
    assert.equal(overwrite?.allow.includes(PermissionFlagsBits.ManageRoles), false);
  }

  assert.equal(INITIAL_TICKET_ROLE_IDS.ilegal, EQUIPE_ILEGAL);
});

test("cada roleId válido gera exatamente um overwrite", () => {
  const duplicateRoleId = "1542750669520244836";
  const overwrites = buildTicketPermissionOverwrites({
    everyoneRoleId: "everyone",
    botUserId: "bot",
    authorId: "author",
    visibilityRoleIds: [
      duplicateRoleId,
      "id-invalido",
      duplicateRoleId,
      duplicateRoleId,
    ],
  });

  assert.equal(overwrites.filter(({ id }) => id === duplicateRoleId).length, 1);
  assert.equal(overwrites.some(({ id }) => id === "id-invalido"), false);
});

test("ver um canal não adiciona cargo global às equipes aceitas pelo claim", () => {
  for (const roleId of [
    ...GLOBAL_ROLES,
    "1520917936888352828",
    "1548455576835596348",
    "1548456155028922518",
    RESPONSAVEL_ILEGAL,
  ]) {
    assert.equal(Object.values(INITIAL_TICKET_ROLE_IDS).includes(roleId), false);
  }
});
