"use client";

import { useState } from "react";
import { FUNDRAISING_ROUNDS, type RoundKey } from "@/lib/fundraising/rules";

export default function InvestorHistory({ roundKey, routes, busy, setBusy, onSaved }: {
  roundKey: RoundKey; routes: { id: string; name: string; status: string; routeType: string }[];
  busy: boolean; setBusy: (busy: boolean) => void; onSaved: (id: string) => Promise<void>;
}) {
  const [event, setEvent] = useState("WARM_INBOUND");
  const [message, setMessage] = useState("");
  const field = "w-full rounded border p-2 text-sm";
  const label = FUNDRAISING_ROUNDS[roundKey].label;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/fundraising", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...values, action: "RECORD_VERIFIED_HISTORY", roundKey,
          at: `${values.at}:00+04:00`, reviewed: values.reviewed === "on",
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Investor history could not be recorded.");
      form.reset();
      setEvent("WARM_INBOUND");
      setMessage(result.replay ? "Already recorded." : "Verified investor event recorded.");
      try { await onSaved(result.id); } catch { setMessage("Event recorded. Refresh to load the investor route."); }
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }

  return <details className="space-y-2 rounded-lg border bg-white p-4">
    <summary className="cursor-pointer font-medium">Reconcile verified investor history</summary>
    <form onSubmit={submit}>
      <fieldset disabled={busy} className="space-y-3">
        <p className="text-sm text-gray-600">Recording for <strong>{label}</strong>. Compare the original message or acknowledgement with the selected investor route.</p>
        <label className="block text-sm">Event
          <select className={field} name="event" value={event} onChange={e => setEvent(e.target.value)}>
            <option value="WARM_INBOUND">Warm inbound (create a separate investor route)</option>
            <option value="APPLICATION_SUBMITTED">Application submitted</option>
            <option value="FOUNDER_REPLY">Founder reply already sent</option>
            <option value="REJECTION">Rejection received</option>
          </select>
        </label>
        {event === "WARM_INBOUND"
          ? <label className="block text-sm">Firm and contact name<input name="name" required maxLength={200} className={field} /></label>
          : <label className="block text-sm">Affected route<select name="id" required className={field} defaultValue="">
            <option value="">Select the verified route</option>
            {routes.map(route => <option key={route.id} value={route.id}>{route.name} · {route.routeType} · {route.status.replaceAll("_", " ")}</option>)}
          </select></label>}
        <label className="block text-sm">Actual date and time (Dubai)<input name="at" type="datetime-local" required className={field} /></label>
        <label className="block text-sm">Source reference<input name="reference" required maxLength={500} placeholder="Message ID or acknowledgement reference" className={field} /></label>
        <label className="block text-sm">Evidence summary<textarea name="evidence" required maxLength={20000} rows={3} className={field} /></label>
        <label className="flex gap-2 text-sm"><input name="reviewed" type="checkbox" required /> I verified the venture, investor, timestamp and source reference.</label>
        <button type="submit" className="rounded bg-brand-700 px-3 py-2 text-sm text-white disabled:opacity-40">Record verified event</button>
      </fieldset>
    </form>
    {message && <p role="status" className="text-sm">{message}</p>}
  </details>;
}
