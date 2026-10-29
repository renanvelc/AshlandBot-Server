import { getAppEnvironment } from "./runtimeEnvironment.js";

const LEGACY_INITIAL_TICKET_ROLE_IDS: Readonly<Record<string, string | null>> = {
  suporte: "1520918376065798326",
  denuncia: "1542750669520244836",
  bugs: null,
  eventos: "1544080659386077224",
  creators: "1547745200942751864",
  lore: "1542739636898758706",
  financeiro: "1547745797586554910",
  doacoes: null,
  ilegal: "1547745566291787868",
  fraternidade: "1521162540825186344",
  universidade: "1547745286481387551",
  parcerias: null,
};

const LEGACY_ADDITIONAL_VIEW_ROLE_IDS: Readonly<Record<string, readonly string[]>> = {
  suporte: [],
  denuncia: ["1548455499870113882"],
  bugs: ["1520918376065798326"],
  eventos: ["1520917936888352828", "1548455576835596348"],
  creators: ["1548455771333853407"],
  lore: ["1548455429808455740"],
  financeiro: ["1548456155028922518"],
  doacoes: [],
  ilegal: ["1547745566291787868", "1548456025508675697"],
  fraternidade: [],
  universidade: [],
  parcerias: [],
  proposta: ["1547745022290432043", "1548455755815063572"],
};

export const SERVICE_ROUTING_ROLES = [
  { label: "C-Level", roleId: "1520917936888352828" },
  { label: "Administrador", roleId: "1520917033393586296" },
  { label: "Supervisor", roleId: "1541221082940313670" },
  { label: "Moderador", roleId: "1520918513328455829" },
  { label: "Equipe Polícia", roleId: "1542600505262608456" },
  { label: "Equipe Mecânica", roleId: "1542601150048632932" },
  { label: "Equipe Lore", roleId: "1542739636898758706" },
  { label: "Equipe Denúncias", roleId: "1542750669520244836" },
  { label: "Equipe Eventos", roleId: "1544080659386077224" },
  { label: "Equipe Bombeiros", roleId: "1547744695462142042" },
  { label: "Equipe Hospital", roleId: "1547744816450764891" },
  { label: "Equipe Comércios", roleId: "1547745022290432043" },
  { label: "Equipe Creators", roleId: "1547745200942751864" },
  { label: "Equipe Fraternidade", roleId: "1521162540825186344" },
  { label: "Equipe Universidade", roleId: "1547745286481387551" },
  { label: "Equipe Judiciário", roleId: "1547745398670622740" },
  { label: "Equipe Ilegal", roleId: "1547745566291787868" },
  { label: "Equipe Comunicações", roleId: "1547745688799150121" },
  { label: "Equipe Financeiro", roleId: "1547745797586554910" },
] as const;

const LEGACY_CLAIM_BYPASS_ROLE_IDS = [
  "1478758261300789491",
  "1520917936888352828",
  "1521163046184288387",
] as const;
const LEGACY_DENUNCIA_MANAGER_ROLE_IDS = [
  "1542750669520244836",
  "1548455499870113882",
] as const;
const LEGACY_ILEGAL_CATEGORY_ID = "1560795330646376549";
const DISCORD_ID = /^[1-9]\d{16,19}$/;

function parsedJson<T>(key: string, fallback: T): T {
  const raw = process.env[key]?.trim();
  if (!raw) return getAppEnvironment() === "production" ? fallback : ({} as T);
  try {
    return JSON.parse(raw) as T;
  } catch {
    return getAppEnvironment() === "production" ? fallback : ({} as T);
  }
}

export function configuredInitialTicketRoleIds(): Readonly<Record<string, string | null>> {
  return parsedJson("TICKET_INITIAL_ROLE_IDS_JSON", LEGACY_INITIAL_TICKET_ROLE_IDS);
}

export function configuredAdditionalViewRoleIds(): Readonly<Record<string, readonly string[]>> {
  return parsedJson("TICKET_ADDITIONAL_VIEW_ROLE_IDS_JSON", LEGACY_ADDITIONAL_VIEW_ROLE_IDS);
}

function configuredIdList(key: string, fallback: readonly string[]): readonly string[] {
  const raw = process.env[key]?.trim();
  if (!raw) return getAppEnvironment() === "production" ? fallback : [];
  return [...new Set(raw.split(",").map((id) => id.trim()).filter((id) => DISCORD_ID.test(id)))];
}

export function configuredClaimBypassRoleIds(): readonly string[] {
  return configuredIdList("CLAIM_AREA_BYPASS_ROLE_IDS", LEGACY_CLAIM_BYPASS_ROLE_IDS);
}

export function configuredDenunciaManagerRoleIds(): readonly string[] {
  return configuredIdList("DENUNCIA_PARTICIPANT_MANAGER_ROLE_IDS", LEGACY_DENUNCIA_MANAGER_ROLE_IDS);
}

export function configuredIlegalCategoryId(): string {
  const configured = process.env.ILEGAL_TICKET_CATEGORY_ID?.trim();
  return configured || (getAppEnvironment() === "production" ? LEGACY_ILEGAL_CATEGORY_ID : "");
}

export function configuredTicketCategoryIds(): Readonly<Record<string, string | undefined>> {
  return {
    suporte: process.env.SUPPORT_TICKET_CATEGORY_ID,
    denuncia: process.env.DENUNCIA_TICKET_CATEGORY_ID,
    bugs: process.env.BUGS_TICKET_CATEGORY_ID,
    eventos: process.env.EVENTOS_TICKET_CATEGORY_ID,
    creators: process.env.CREATORS_TICKET_CATEGORY_ID,
    lore: process.env.LORE_TICKET_CATEGORY_ID,
    financeiro: process.env.FINANCEIRO_TICKET_CATEGORY_ID,
    doacoes: process.env.DOACOES_TICKET_CATEGORY_ID,
    ilegal: configuredIlegalCategoryId(),
    fraternidade: process.env.FRATERNIDADE_TICKET_CATEGORY_ID,
    universidade: process.env.UNIVERSIDADE_TICKET_CATEGORY_ID,
    parcerias: process.env.PARCERIAS_TICKET_CATEGORY_ID,
  };
}
