import { hasSupersededBrandSprkAsk, fundraisingRound, type Draft, type RoundKey } from "./rules";

export const BATCH_LIMIT = 5;
export type BatchCandidate = {
  id: string; name: string; roundKey: RoundKey; updatedAt: string;
  status: string; priority: string; sourceStatus: string; firstSentAt: string | null;
  contact: { email: string | null } | null; drafts: Draft[];
  dispatches: { state: string }[];
};

export function eligibleBatchDraft(route: BatchCandidate, excludedEmails: string[]): Draft | undefined {
  const email = route.contact?.email?.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      route.status !== "NOT_STARTED" || route.priority !== "Now" ||
      route.firstSentAt || route.dispatches.length || excludedEmails.includes(email) ||
      route.sourceStatus.toLowerCase().includes("submitted")) return;
  const url = fundraisingRound(route.roundKey).briefingUrl;
  return route.drafts.find(d => d.channel.toUpperCase() === "EMAIL" && !!d.subject.trim() &&
    !!d.body.trim() && !hasSupersededBrandSprkAsk(route.roundKey, d.subject, d.body) && d.body.includes(url) && !d.condition.toLowerCase().includes("original acknowledgement thread"));
}

export function dubaiDayStart(now: Date): Date {
  const local = new Date(now.getTime() + 4 * 3600000);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - 4 * 3600000);
}
