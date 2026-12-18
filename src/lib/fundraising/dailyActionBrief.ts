/** Read-only prioritization of saved fundraising evidence. No send or write authority. */
export type BriefRoute = {
  id: string;
  roundKey: string;
  name: string;
  priority: string;
  status: string;
  sourceStatus: string;
  firstSentAt: string | null;
  lastSentAt: string | null;
  contact: { email: string | null } | null;
  tasks: { id: string; dueDate: string | null }[];
  dispatches: { state: string }[];
  drafts: { subject: string; body: string; channel: string; condition: string }[];
};
type ActionKind = "RECONCILE" | "HISTORY" | "CONVERSATION" | "FOLLOWUP" | "QUALIFY" | "REVIEW_DRAFT";
export type BriefAction = {
  id: string; kind: ActionKind; reason: string; next: string; rank: number; dueDay: string | null;
};
const inactive = new Set(["PAUSED", "REJECTED", "HOLD", "COMMITTED"]);
const openConversation = new Set(["REPLIED", "MEETING", "DILIGENCE"]);
const email = (p: BriefRoute) => p.contact?.email?.trim().toLowerCase() || "";
const history = (p: BriefRoute) => p.status === "SUBMITTED_PREVIOUSLY" ||
  p.sourceStatus.trim().toLowerCase() === "submitted previously" ||
  p.drafts.some(d => d.condition.toLowerCase().includes("original acknowledgement thread"));
const hasContactHistory = (p: BriefRoute) => history(p) || !!p.firstSentAt || !!p.lastSentAt ||
  ["CONTACTED", "REPLIED", "MEETING", "DILIGENCE", "COMMITTED", "REJECTED"].includes(p.status) ||
  p.dispatches.length > 0;
export function dubaiCalendarDay(value: string | Date): string | null {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time + 4 * 3600000).toISOString().slice(0,10) : null;
}
export function briefFollowups(p: BriefRoute) {
  return p.tasks.filter(t => t.id === `fundraise_${p.id}_1` || t.id === `fundraise_${p.id}_2`)
    .sort((a,b) => (dubaiCalendarDay(a.dueDate ?? "") ?? "9999").localeCompare(dubaiCalendarDay(b.dueDate ?? "") ?? "9999"));
}
export function buildDailyActionBrief(routes: readonly BriefRoute[], roundKey: string,
  crossVentureContactEmails: readonly string[], now: Date): BriefAction[] {
  const today = dubaiCalendarDay(now);
  if (!today) return [];
  const scoped = routes.filter(p => p.roundKey === roundKey);
  const contacted = new Set(crossVentureContactEmails.map(e => e.trim().toLowerCase()).filter(Boolean));
  // Repeated recipient across routes is not proof of duplicate submission, but requires review.
  const counts = new Map<string, number>();
  for (const p of scoped) if (email(p)) counts.set(email(p), (counts.get(email(p)) ?? 0) + 1);
  const actions: BriefAction[] = [];
  const seen = new Set<string>();
  for (const p of scoped) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    const dueDay = briefFollowups(p).map(t => dubaiCalendarDay(t.dueDate ?? ""))
      .find(day => day !== null && day <= today) ?? null;
    const add = (kind: ActionKind, rank: number, reason: string, next: string) =>
      actions.push({id:p.id,kind,rank,reason,next,dueDay});
    if (p.dispatches.length) {
      add("RECONCILE", 0, "Unresolved delivery", "Verify the previous attempt against Sent and CRM. Do not retry.");
      continue;
    }
    if (p.priority === "Hold" || inactive.has(p.status)) continue;
    const recipient = email(p);
    if (history(p) || (recipient && (contacted.has(recipient) || (counts.get(recipient) ?? 0) > 1))) {
      add("HISTORY", 1, history(p) ? "Historical submission / thread" : "Recipient overlaps another CRM route",
        "Reconcile the existing history and intended venture before preparing any new contact.");
      continue;
    }
    if (openConversation.has(p.status)) {
      add("CONVERSATION", 2, "Active investor conversation", "Review the latest recorded interaction and existing thread; prepare the agreed next step.");
      continue;
    }
    if (dueDay && hasContactHistory(p)) {
      add("FOLLOWUP", 3, dueDay < today ? "Overdue follow-up" : "Follow-up due today",
        "Check for a newer reply and review the existing thread before preparing a follow-up.");
      continue;
    }
    if (!["NOT_STARTED", "NEEDS_QUALIFICATION"].includes(p.status)) continue;
    if (hasContactHistory(p)) {
      add("HISTORY", 1, "Outreach history conflicts with route status", "Reconcile the sent history before preparing initial outreach.");
      continue;
    }
    const draft = p.drafts.some(d => d.channel.trim().toUpperCase() === "EMAIL" && d.subject.trim() && d.body.trim());
    if (p.status === "NEEDS_QUALIFICATION" || p.priority !== "Now" || !recipient || !draft) {
      add("QUALIFY", 5, "Qualification or draft incomplete", "Verify recipient, fit, route provenance and draft before any outreach.");
      continue;
    }
    add("REVIEW_DRAFT", 4, "Saved initial draft", "Review source evidence, exact recipient and message. No send is authorized by this brief.");
  }
  const names = new Map(scoped.map(p => [p.id,p.name]));
  return actions.sort((a,b) => a.rank-b.rank ||
    (a.dueDay ?? "9999").localeCompare(b.dueDay ?? "9999") ||
    (names.get(a.id) ?? "").localeCompare(names.get(b.id) ?? "") || a.id.localeCompare(b.id));
}
