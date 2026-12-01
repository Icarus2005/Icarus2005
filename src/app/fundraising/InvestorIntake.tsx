"use client";
import { useRef,useState } from "react";
import type { RoundKey } from "@/lib/fundraising/rules";
type Row = { firm:string;country:string;email:string;source:string;subject:string;body:string;condition:string };
type Preview = {row:Row;operation:string;block:string};
const example = JSON.stringify({roundKey:"<selected-round-key>",rows:[{firm:"Example firm",country:"AE",email:"investments@example.test",source:"https://example.test/contact",subject:"Example subject",body:"Example message including the selected venture investor briefing link",condition:"Verify recipient, investment fit and prior correspondence"}]},null,2);

export default function InvestorIntake({roundKey,busy,setBusy,reload}:{roundKey:RoundKey;busy:boolean;setBusy:(b:boolean)=>void;reload:()=>Promise<void>}) {
  const [raw,setRaw]=useState("");
  const [preview,setPreview]=useState<Preview[]>([]);
  const [token,setToken]=useState("");
  const [approved,setApproved]=useState(false);
  const [notice,setNotice]=useState("");
  const inFlight=useRef(false);
  function replace(value:string){setRaw(value);setPreview([]);setToken("");setApproved(false);setNotice("");}
  async function run(commit:boolean){
    if(inFlight.current||busy||(commit&&(!approved||!token)))return;
    inFlight.current=true;setBusy(true);setNotice("");
    try{
      const parsed=JSON.parse(raw);
      if(parsed.roundKey!==roundKey)throw new Error("Intake must declare the currently selected venture.");
      const response=await fetch("/api/fundraising",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:commit?"INTAKE_COMMIT":"INTAKE_PREVIEW",roundKey,rows:parsed.rows,...(commit?{reviewed:true,token}:{})})});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||"Intake failed.");
      if(commit){replace("");setNotice(data.count+" investor route(s) prepared. No email sent.");try{await reload();}catch{setNotice(data.count+" investor route(s) prepared. Refresh CRM before preparing a batch.");}}
      else{setPreview(data.rows);setToken(data.token);setApproved(false);}
    }catch(e){setNotice((e as Error).message);setApproved(false);if(commit){setToken("");setPreview([]);}}
    finally{setBusy(false);inFlight.current=false;}
  }
  return <details className="rounded-lg border bg-white p-4">
    <summary className="cursor-pointer font-medium">Prepare investor contacts and email drafts in bulk</summary>
    <p className="my-2 text-sm text-gray-600">Paste or upload up to five researched investor email routes for this venture. Preview exact recipients, messages and source evidence, then create or link the contacts and save drafts. No email is sent by intake.</p>
    <textarea aria-label="Investor intake JSON" className="w-full rounded border p-2 font-mono text-xs" rows={7} placeholder={example} value={raw} disabled={busy} onChange={e=>replace(e.target.value)}/>
    <div className="flex flex-wrap gap-2 items-center my-2">
      <label className="text-sm">Upload JSON <input aria-label="Investor intake JSON file" type="file" accept=".json,application/json" disabled={busy} onChange={async e=>{const f=e.target.files?.[0];e.target.value="";if(f){if(f.size>2000000){setNotice("File exceeds 2 MB.");return;}replace(await f.text());}}}/></label>
      <button type="button" disabled={busy||!raw.trim()} className="rounded border px-3 py-2 text-sm disabled:opacity-40" onClick={()=>void run(false)}>Preview intake</button>
    </div>
    {preview.map(p=><article key={p.row.email} className="my-2 rounded border p-3 text-sm space-y-1">
      <p><strong>{p.row.firm}</strong> · {p.operation}</p>
      <p>Recipient: {p.row.email} · Country: {p.row.country}</p>
      <p>Source: <a className="underline break-all" href={p.row.source} target="_blank" rel="noopener noreferrer">{p.row.source}</a></p>
      <p><strong>{p.row.subject}</strong></p><p className="whitespace-pre-wrap break-words">{p.row.body}</p>
      <p>Review condition: {p.row.condition}</p>{p.block&&<p className="font-medium text-red-700">{p.block}</p>}
    </article>)}
    {preview.length>0&&!preview.some(p=>p.block)&&<>
      <label className="flex gap-2 items-start text-sm"><input type="checkbox" disabled={busy} checked={approved} onChange={e=>setApproved(e.target.checked)}/><span>I checked recipient sources, fit, correspondence history and all proposed drafts. Prepare these CRM records only; sending requires separate batch approval.</span></label>
      <button type="button" disabled={busy||!approved||!token} className="mt-2 rounded bg-brand-700 px-3 py-2 text-white text-sm disabled:opacity-40" onClick={()=>void run(true)}>Save reviewed intake</button>
    </>}
    {notice&&<p role="status" className="mt-2 text-sm">{notice}</p>}
  </details>;
}
