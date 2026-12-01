"use client";

import { useRef, useState } from "react";
import { BATCH_LIMIT, eligibleBatchDraft, type BatchCandidate } from "@/lib/fundraising/batch";
import { fundraisingRound } from "@/lib/fundraising/rules";

type Item = { id: string; name: string; to: string; subject: string; body: string; condition: string; expectedRound: string; expectedUpdatedAt: string; key: string };
type Result = { name: string; status: string };

export default function InvestorBatchReview({ routes, excludedEmails, configured, busy, setBusy, reload }: {
  routes: BatchCandidate[]; excludedEmails: string[]; configured: boolean; busy: boolean;
  setBusy: (value: boolean) => void; reload: () => Promise<void>;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [approved, setApproved] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const inFlight = useRef(false);
  const candidates = routes.map(route => ({ route, draft: eligibleBatchDraft(route, excludedEmails) })).filter(x => x.draft);
  function prepare() {
    const seen = new Set<string>();
    const next: Item[] = [];
    for (const { route, draft } of candidates) {
      const to = route.contact?.email?.trim().toLowerCase();
      if (!draft || !to || seen.has(to)) continue;
      seen.add(to);
      next.push({ id: route.id, name: route.name, to, subject: draft.subject, body: draft.body,
        condition: draft.condition, expectedRound: route.roundKey, expectedUpdatedAt: route.updatedAt, key: crypto.randomUUID() });
      if (next.length === BATCH_LIMIT) break;
    }
    setItems(next); setApproved(false); setResults([]);
  }
  async function send() {
    if (inFlight.current || busy || !approved || !configured || !items.length) return;
    inFlight.current = true; setBusy(true); setApproved(false);
    const reviewed = [...items];
    const outcomes: Result[] = [];
    try {
      for (let i = 0; i < reviewed.length; i++) {
        const item = reviewed[i];
        try {
          const response = await fetch("/api/fundraising", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...item, action: "SEND", batch: true, kind: "INITIAL", approved: true, conditionsConfirmed: true }) });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "Review delivery before retrying.");
          outcomes.push({ name: item.name, status: result.replay ? "Previously recorded send" : "Provider accepted; recorded" });
        } catch {
          outcomes.push({ name: item.name, status: "Stopped: check CRM and Zoho Sent before retrying; delivery may be uncertain." });
          reviewed.slice(i + 1).forEach(r => outcomes.push({ name: r.name, status: "Not attempted" }));
          break;
        }
        setResults([...outcomes]);
      }
      setResults([...outcomes]);
      setItems([]);
      try { await reload(); } catch { setResults([...outcomes, { name: "CRM refresh", status: "Refresh manually before preparing another batch." }]); }
    } finally { inFlight.current = false; setBusy(false); }
  }
  return <section className="rounded-lg border bg-white p-4 space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="font-semibold">Investor email batch</h2><p className="text-sm text-gray-600">Review up to five saved initial emails, then send individually via Zoho with one approval. Follow-ups remain manual.</p></div>
      <button type="button" disabled={busy || !configured || !candidates.length} className="rounded border px-3 py-2 text-sm disabled:opacity-40" onClick={prepare}>Prepare batch</button>
    </div>
    <p className="text-sm">{candidates.length} eligible draft route(s) in this view. Only Now / Not started routes with a linked email, saved email draft and venture briefing link are included.</p>
    {!configured && <p className="text-sm text-amber-800">Zoho is not configured or CRM is still loading.</p>}
    {!candidates.length && <p className="text-sm text-gray-600">Qualify the recipient, link a verified contact, save an email draft with the investor briefing link, and review previous outreach first.</p>}
    {items.map(item => <article key={item.key} className="rounded border p-3 space-y-2">
      <div className="flex justify-between gap-3"><strong>{item.name} · {fundraisingRound(item.expectedRound).label}</strong>
        <button type="button" disabled={busy} className="text-sm underline" onClick={() => {setItems(rows => rows.filter(r => r.id !== item.id)); setApproved(false);}}>Remove</button></div>
      <p className="text-sm break-all">To: {item.to}</p><p className="text-sm font-medium">Subject: {item.subject}</p>
      <p className="text-sm whitespace-pre-wrap break-words">{item.body}</p>
      {item.condition && <p className="text-xs text-amber-800">Sending condition: {item.condition}</p>}
    </article>)}
    {items.length > 0 && <>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={approved} disabled={busy} onChange={e => setApproved(e.target.checked)} />
        <span>I checked each recipient, exact message, sending condition, previous CRM, email and LinkedIn correspondence, and approve these {items.length} emails for sending now.</span></label>
      <button type="button" disabled={busy || !approved || !configured} className="rounded bg-brand-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-40" onClick={() => void send()}>{busy ? "Working…" : "Approve and send batch via Zoho"}</button>
      <p className="text-xs text-gray-600">Stops on the first error. No automatic retry. Keep this page open until the results appear. The batch budget counts up to five CRM delivery attempts across both ventures per Dubai day; individual sending remains separate.</p>
    </>}
    {results.length > 0 && <div role="status" className="space-y-1 border-t pt-3">{results.map((r,i) => <p key={i} className="text-sm"><strong>{r.name}:</strong> {r.status}</p>)}</div>}
  </section>;
}
