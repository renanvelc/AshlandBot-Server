import { APIEmbedField } from "discord.js";
import { DenunciaReportStatus } from "../data/serviceAssignmentStore.js";

export const DENUNCIA_STATUS_LABELS: Record<DenunciaReportStatus, string> = {
  OPEN: "\u{1F534} Aberto",
  IN_ANALYSIS: "\u{1F7E1} Em análise",
  COMPLETED: "\u{1F7E2} Concluso",
};

export function buildDenunciaStatusField(
  status: DenunciaReportStatus,
): APIEmbedField {
  return {
    name: "Status",
    value: DENUNCIA_STATUS_LABELS[status],
    inline: true,
  };
}
