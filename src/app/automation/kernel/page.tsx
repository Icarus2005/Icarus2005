"use client";
import {useRef,useState} from "react";
import Link from "next/link";
import type { KernelPilotResult } from "@/lib/automation/kernelPilot";
export default function KernelPilotPage(){
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<KernelPilotResult|null>(null);
  const [error,setError]=useState("");
  const [approved,setApproved]=useState(false);
  const active=useRef(false);
  async function run(){
    if(active.current||!approved)return;
    active.current=true;setBusy(true);setApproved(false);setError("");setResult(null);
    try {
      const response=await fetch("/api/automation/kernel/pilot",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"RUN_PILOT"}),cache:"no-store"});
      const data=await response.json();
      if(Array.isArray(data.steps))setResult(data);
      else setError(data.error||"Unexpected response. Review Kernel sessions before retrying.");
    }catch{setError("Connection interrupted. Check Kernel sessions before retrying.");}
    finally{active.current=false;setBusy(false);}
  }
  return <main className="max-w-3xl mx-auto space-y-5 p-6">
    <Link href="/fundraising" className="underline text-sm">Back to Funding</Link>
    <h1 className="text-2xl font-semibold">Kernel browser connection pilot</h1>
    <p className="text-sm text-gray-600">A single, headless browser opens the public example.com test page, verifies the response and is terminated. No credentials, persistent profiles, submissions, purchases or client information are used. The browser has a 60-second inactivity timeout.</p>
    <section className="rounded-lg border bg-white p-4 space-y-3">
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={approved} disabled={busy} onChange={e=>setApproved(e.target.checked)}/>I approve one metered browser lifecycle test.</label>
      <button disabled={busy||!approved} onClick={()=>void run()} className="rounded bg-brand-700 px-4 py-2 text-sm text-white disabled:opacity-40">{busy?"Running test…":"Run connection test"}</button>
      <p className="text-xs text-gray-500">Production only. No automatic retries. Keep the page open until the result is displayed.</p>
    </section>
    {error&&<p role="alert" className="rounded border p-3 text-red-700">{error}</p>}
    {result&&<section aria-live="polite" className="rounded-lg border bg-white p-4 space-y-2">
      <h2 className="font-semibold">{result.ok?"Connection verified":"Connection not fully verified"}</h2>
      {result.steps.map(s=><div key={s.stage} className="border-t pt-2 text-sm"><strong>{s.stage}: {s.ok?"Passed":"Failed"}</strong> · {s.ms} ms {s.status?"· HTTP "+s.status:""}{s.detail&&<p>{s.detail}</p>}</div>)}
      <p className="text-sm">Cleanup: {result.cleanup} · Total: {result.totalMs} ms</p>
      {result.title&&<p className="text-sm">Verified page: {result.title}</p>}
      <p className="text-xs text-gray-500">Checked: {result.checkedAt}</p>
      {result.cleanup==="unconfirmed"&&<p className="text-sm text-red-700">Check the Kernel dashboard for any remaining pilot session before rerunning.</p>}
    </section>}
  </main>;
}
