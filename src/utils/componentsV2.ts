import {
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
} from "discord.js";

export const ASHLAND_COLORS = {
  primary: 0x8b0000,
  neutral: 0x2b2d31,
  success: 0x57f287,
  warning: 0xfee75c,
  error: 0xed4245,
} as const;

export type NoticeTone = "note" | "warning";

export function buildV2Title(title: string): TextDisplayBuilder {
  return new TextDisplayBuilder().setContent(`## ${title}`);
}

export function buildV2AuxiliaryText(text: string): TextDisplayBuilder {
  return new TextDisplayBuilder().setContent(`-# ${text}`);
}

export function buildV2Separator(): SeparatorBuilder {
  return new SeparatorBuilder()
    .setDivider(true)
    .setSpacing(SeparatorSpacingSize.Small);
}

export function buildV2Notice(
  text: string,
  tone: NoticeTone = "note",
): TextDisplayBuilder {
  const label = tone === "warning" ? "⚠️ **Atenção:**" : "ℹ️ **Nota:**";
  return new TextDisplayBuilder().setContent(`> ${label} ${text}`);
}
