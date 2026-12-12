"use client";

import { useState } from "react";
import { ROUND_KEY, roundAsk, type Draft } from "@/lib/fundraising/rules";

type Row = { id: string; name: string; version: string; changes: { before: Draft; after: Draft; blocked: boolean }[] };

export default function DraftCorrections({ busy, setBusy, reload }: {
  busy: boolean; setBusy: (busy: boolean) => void; reload: () => Promise<void>;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState("");
  const ready = rows?.flatMap(({ id, version }) =>
    selected[id]?.length ? [{ id, version, draftIds: selected[id] }] : []) ?? [];

  async function run(apply: boolean) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/fundraising", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(apply
          ? { action: "DRAFT_CORRECTION_APPLY", roundKey: ROUND_KEY, reviewed: true, rows: ready }
          : { action: "DRAFT_CORRECTION_PREVIEW", roundKey: ROUND_KEY }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Draft correction failed.");
      setSelected({});
      setRows(apply ? null : result);
      if (apply) {
        setMessage(`Updated ${result.count} draft(s).`);
        try { await reload(); } catch { setMessage(`Updated ${result.count} draft(s). Refresh to load the changes.`); }
      }
    } catch (e) {
      setRows(null);
      setSelected({});
      setMessage((e as Error).message);
    } finally { setBusy(false); }
  }

  return <details className="space-y-3 rounded-lg border bg-white p-4">
    <summary className="cursor-pointer font-medium">Correct outdated BrandSprk drafts</summary>
    <p className="text-sm text-gray-600">{roundAsk(ROUND_KEY)} Compare each draft before applying the proposed changes. Edit drafts individually if they contain conflicting claims or figures.</p>
    <button type="button" className="rounded border px-3 py-2 text-sm" disabled={busy} onClick={() => void run(false)}>Find outdated drafts</button>
    {rows?.length === 0 && <p role="status" className="text-sm">No matching drafts in active routes.</p>}
    {rows?.map(row => <section key={row.id} className="space-y-2 border-t pt-2">
      <h3 className="font-medium">{row.name}</h3>
      {row.changes.map(({ before, after, blocked }) => <details key={before.id} className="rounded border p-2 text-sm">
        <summary className="cursor-pointer">{before.subject}</summary>
        {blocked ? <p>Review this draft individually. The route has matching history or a delivery that needs reconciliation.</p> : <>
          <div className="my-2 grid gap-3 md:grid-cols-2">
            {([["Current draft", before], ["Proposed draft", after]] as const).map(([label, draft]) => {
              return <div key={label} className="min-w-0 rounded bg-gray-50 p-2">
                <p className="font-semibold">{label}</p>
                <p className="break-words">{draft.subject}</p>
                <p className="whitespace-pre-wrap break-words">{draft.body}</p>
              </div>;
            })}
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" disabled={busy}
            checked={(selected[row.id] ?? []).includes(before.id)}
            onChange={e => {
              const checked = e.currentTarget.checked;
              setSelected(current => {
                const ids = current[row.id] ?? [];
                return { ...current, [row.id]: checked ? [...ids, before.id] : ids.filter(id => id !== before.id) };
              });
            }} /> I reviewed this change</label>
        </>}
      </details>)}
    </section>)}
    {ready.length > 0 && <button type="button" className="rounded bg-brand-700 px-3 py-2 text-sm text-white disabled:opacity-40"
      disabled={busy || ready.length > 50} onClick={() => void run(true)}>Apply selected draft corrections</button>}
    {ready.length > 50 && <p className="text-sm">Select at most 50 investor routes at a time.</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
  </details>;
}
