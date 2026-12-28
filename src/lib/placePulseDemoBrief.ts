export const demoBriefGroups = {
  capabilities: "Relevant use cases",
  films: "Relevant films",
  evidence: "Evidence and limitations",
  agenda: "Recommended demonstration agenda",
  questions: "Outstanding discovery questions",
} as const;

type BriefField = keyof typeof demoBriefGroups;
export type DemoBrief = Record<BriefField, string[]> & { language: "ar" | "en" | null };
const fields = Object.keys(demoBriefGroups) as BriefField[];

export function parseDemoBrief(value: unknown): DemoBrief | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const brief = value as Record<string, unknown>;
  if (Object.keys(brief).length !== fields.length + 1 ||
      !(brief.language === null || brief.language === "ar" || brief.language === "en")) return null;

  const lines = {} as Record<BriefField, string[]>;
  for (const field of fields) {
    const list = brief[field];
    if (!Array.isArray(list) || list.length > 5 || !list.every(item =>
      typeof item === "string" && item.length > 0 && item.length <= 300 &&
      item === item.trim() && !/[\p{Cc}\p{Cf}]/u.test(item)
    )) return null;
    lines[field] = list;
  }
  if (!lines.agenda.length || !lines.evidence.length || Buffer.byteLength(JSON.stringify(brief)) > 4096) return null;
  return { language: brief.language, ...lines };
}
