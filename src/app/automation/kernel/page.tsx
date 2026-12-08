"use client";
import {useRef,useState} from "react";
import Link from "next/link";
import type { KernelPilotResult, ApplicationTarget } from "@/lib/automation/kernelPilot";

type DocumentBinding={id:string;version:string;sha256:string;bytes:number};
type DocumentReceipt={id:string;digest:string;expiresAt:number;proof:string};
type InternalPacket={version:1;mode:"internal-only";profile:{venture:"BRANDSPRK";name:string;website:string;targetUsd:string;source:string};attachment:DocumentBinding;route:null;externalAttachmentReady:false;submissionAuthorized:false};
type DocumentReview={binding:DocumentBinding;receipt:DocumentReceipt;packet:InternalPacket};
function isInternalPacket(value:unknown,binding:DocumentBinding):value is InternalPacket{
  if(!value||typeof value!=="object")return false;
  const p=value as InternalPacket;
  return p.version===1&&p.mode==="internal-only"&&p.route===null&&p.externalAttachmentReady===false&&p.submissionAuthorized===false&&
    p.profile?.venture==="BRANDSPRK"&&typeof p.profile.name==="string"&&typeof p.profile.website==="string"&&typeof p.profile.targetUsd==="string"&&typeof p.profile.source==="string"&&
    isDocumentBinding(p.attachment)&&sameDocument(p.attachment,binding);
}
function isDocumentBinding(value:unknown):value is DocumentBinding{
  if(!value||typeof value!=="object")return false;
  const v=value as DocumentBinding;
  return typeof v.id==="string"&&/^[a-zA-Z0-9_-]{16,128}$/.test(v.id)&&v.version==="BrandSprk-V07-outbound"&&typeof v.sha256==="string"&&/^[a-f0-9]{64}$/.test(v.sha256)&&Number.isSafeInteger(v.bytes)&&v.bytes>=8&&v.bytes<=2_000_000;
}
function isDocumentReceipt(value:unknown):value is DocumentReceipt{
  if(!value||typeof value!=="object")return false;
  const v=value as DocumentReceipt;
  return typeof v.id==="string"&&/^[a-f0-9]{32}$/.test(v.id)&&typeof v.digest==="string"&&/^[a-f0-9]{64}$/.test(v.digest)&&typeof v.proof==="string"&&/^[a-f0-9]{64}$/.test(v.proof)&&Number.isSafeInteger(v.expiresAt)&&v.expiresAt>Date.now();
}
const sameDocument=(a:DocumentBinding,b:DocumentBinding)=>a.id===b.id&&a.version===b.version&&a.sha256===b.sha256&&a.bytes===b.bytes;
const sameReceipt=(a:DocumentReceipt,b:DocumentReceipt)=>a.id===b.id&&a.digest===b.digest&&a.expiresAt===b.expiresAt&&a.proof===b.proof;

function PrivateDeckPanel({ownerToken,busy,setBusy}:{ownerToken:string;busy:boolean;setBusy:(v:boolean)=>void}){
  const [file,setFile]=useState<File|null>(null);
  const [ingestConsent,setIngestConsent]=useState(false);
  const [review,setReview]=useState<DocumentReview|null>(null);
  const [confirm,setConfirm]=useState(false);
  const [saved,setSaved]=useState(false);
  const [status,setStatus]=useState("");
  const active=useRef(false);
  const picker=useRef<HTMLInputElement>(null);
  function resetReview(){setReview(null);setConfirm(false);setSaved(false);}
  async function perform(action:"INGEST"|"REVIEW"|"RESUME_REVIEW"|"CONFIRM_REVIEW"|"READ"){
    if(active.current||busy||!ownerToken)return;
    if(action==="INGEST"&&(!file||!ingestConsent||file.size<8||file.size>2_000_000||!file.name.toLowerCase().endsWith(".pdf")))return;
    if((action==="CONFIRM_REVIEW"||action==="READ")&&(!review||review.receipt.expiresAt<=Date.now())){resetReview();setStatus("Review expired. Inspect the approved object again.");return;}
    if(action==="CONFIRM_REVIEW"&&!confirm)return;
    if(action==="READ"&&!saved)return;
    active.current=true;setBusy(true);setStatus("");
    if(action==="INGEST"||action==="REVIEW"||action==="RESUME_REVIEW")resetReview();
    setConfirm(false);setIngestConsent(false);
    try{
      const body=action==="INGEST"?file:(action==="REVIEW"||action==="RESUME_REVIEW")?undefined:JSON.stringify({receipt:review!.receipt,...(action==="CONFIRM_REVIEW"?{confirmReview:true}:{})});
      const res=await fetch("/api/automation/private-deck",{method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",headers:{"Content-Type":action==="INGEST"?"application/pdf":"application/json","x-application-owner-token":ownerToken,"x-crm-document-action":action},body});
      if(!res.ok){const error=await res.json().catch(()=>null);throw new Error(typeof error?.error==="string"?error.error:"Private document operation failed.");}
      if(action==="READ"){
        if(res.headers.get("content-type")?.split(";")[0]!=="application/pdf"||!review)throw new Error("Unexpected document response.");
        const bytes=await res.arrayBuffer();
        if(bytes.byteLength!==review.binding.bytes)throw new Error("Retrieved byte count does not match the reviewed object.");
        const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
        if(hash!==review.binding.sha256)throw new Error("Retrieved document digest does not match the reviewed object.");
        const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));
        try{const link=document.createElement("a");link.href=url;link.download="BrandSprk_Investor_Teaser_V07_Outbound.pdf";document.body.appendChild(link);link.click();link.remove();}
        finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
        setStatus("Internal download verified by SHA-256. No investor attachment or submission authorized.");
        return;
      }
      const data=await res.json();
      if(data.verified!==true||data.externalAttachmentReady!==false||!isDocumentBinding(data.binding))throw new Error("Unverified document response.");
      if(action==="INGEST"){
        if(data.stored!==true)throw new Error("Storage readback not verified.");
        setFile(null);if(picker.current)picker.current.value="";
        setStatus("Exact approved object stored and verified. Inspect the stored identity before internal retrieval.");
      }else if(action==="REVIEW"){
        if(!isDocumentReceipt(data.receipt)||!isInternalPacket(data.packet,data.binding))throw new Error("Invalid internal packet or review receipt.");
        setReview({binding:data.binding,receipt:data.receipt,packet:data.packet});
        setStatus("Stored identity and canonical CRM facts verified. Review the complete internal packet before confirming retrieval.");
      }else if(action==="RESUME_REVIEW"){
        if(data.reviewSaved!==true||!isDocumentReceipt(data.receipt)||!isInternalPacket(data.packet,data.binding))throw new Error("No verified saved packet review.");
        setReview({binding:data.binding,receipt:data.receipt,packet:data.packet});setSaved(true);
        setStatus("Confirmed internal review restored with its original deadline. External attachment remains disabled.");
      }else{
        if(!review||data.reviewSaved!==true||!isDocumentReceipt(data.receipt)||!sameReceipt(review.receipt,data.receipt)||!sameDocument(review.binding,data.binding)||!isInternalPacket(data.packet,data.binding)||JSON.stringify(data.packet)!==JSON.stringify(review.packet))throw new Error("Review confirmation does not match the inspected packet.");
        setSaved(true);setStatus("Owner review saved. Internal download only; external attachment remains disabled.");
      }
    }catch(e){resetReview();setStatus(e instanceof Error?e.message:"Private document operation failed.");}
    finally{active.current=false;setBusy(false);}
  }
  return <section className="rounded-lg border bg-white p-4 space-y-3 text-sm">
    <h2 className="font-semibold">Private BrandSprk application packet</h2>
    <p>Use only the exact approved corrected V07 outbound PDF. The server must already have its immutable identity and SHA-256 pinned. No fallback, public link, or external upload is permitted.</p>
    <label className="block">Approved PDF <input ref={picker} type="file" accept=".pdf,application/pdf" disabled={busy||!ownerToken} onChange={e=>{setFile(e.target.files?.[0]??null);setIngestConsent(false);resetReview();setStatus("");}}/></label>
    <label className="flex gap-2"><input type="checkbox" checked={ingestConsent} disabled={busy||!ownerToken||!file} onChange={e=>setIngestConsent(e.target.checked)}/>I authorize private CRM storage of this exact approved outbound document only.</label>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy||!ownerToken||!file||!ingestConsent} onClick={()=>void perform("INGEST")} className="rounded border px-3 py-2 disabled:opacity-40">Ingest approved PDF</button>
      <button type="button" disabled={busy||!ownerToken} onClick={()=>void perform("REVIEW")} className="rounded border px-3 py-2 disabled:opacity-40">Inspect stored identity</button>
      <button type="button" disabled={busy||!ownerToken} onClick={()=>void perform("RESUME_REVIEW")} className="rounded border px-3 py-2 disabled:opacity-40">Resume confirmed document review</button>
    </div>
    {review&&<div className="space-y-2 border-t pt-2">
      <h3 className="font-semibold">Internal preparation only (no investor route selected)</h3>
      <dl className="break-all"><dt>Venture</dt><dd>{review.packet.profile.name}</dd><dt>Website</dt><dd>{review.packet.profile.website}</dd><dt>Target (USD)</dt><dd>{review.packet.profile.targetUsd}</dd><dt>Fact provenance</dt><dd>{review.packet.profile.source}</dd><dt>Object identity</dt><dd>{review.binding.id}</dd><dt>Version</dt><dd>{review.binding.version}</dd><dt>SHA-256</dt><dd>{review.binding.sha256}</dd><dt>Bytes</dt><dd>{review.binding.bytes}</dd><dt>Review expires</dt><dd>{new Date(review.receipt.expiresAt).toLocaleString()}</dd></dl>
      {!saved&&<><label className="flex gap-2"><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/>I confirm these current CRM facts and this exact attachment for internal preparation and retrieval only, not investor transmission.</label><button type="button" disabled={busy||!confirm} onClick={()=>void perform("CONFIRM_REVIEW")} className="rounded border px-3 py-2 disabled:opacity-40">Confirm internal review</button></>}
      {saved&&<button type="button" disabled={busy} onClick={()=>void perform("READ")} className="rounded border px-3 py-2 disabled:opacity-40">Verify and download privately</button>}
    </div>}
    {status&&<p role="status">{status}</p>}
  </section>;
}

export default function KernelPilotPage(){
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<KernelPilotResult|null>(null);
  const [error,setError]=useState("");
  const [approved,setApproved]=useState(false);
  // In-memory only: never persist the independent owner credential or include it in a URL.
  const [ownerToken,setOwnerToken]=useState("");
  const [ownerRevision,setOwnerRevision]=useState(0);
  const [ownerCheck,setOwnerCheck]=useState("");
  const [fixture,setFixture]=useState<{ok?:boolean;token?:string;expiresAt?:number;verified?:boolean;cleanup?:string;error?:string;fields?:Record<string,string>}|null>(null);
  const [answerReview,setAnswerReview]=useState<{label:string;kind:string;required:boolean;status:string;value?:string;source?:string;verifiedAt?:string}[]>([]);
  const [reviewReceipt,setReviewReceipt]=useState("");
  const [profile,setProfile]=useState("");
  const [profileReviewed,setProfileReviewed]=useState(false);
  const [canonicalDigest,setCanonicalDigest]=useState("");
  const [confirmCanonical,setConfirmCanonical]=useState(false);
  const [savedCanonical,setSavedCanonical]=useState("");
  function clearReview(){setAnswerReview([]);setReviewReceipt("");setProfile("");setProfileReviewed(false);setCanonicalDigest("");setConfirmCanonical(false);setSavedCanonical("");}
  async function canonicalAction(action:"CANONICAL_REVIEW"|"SAVE_CANONICAL_REVIEW"|"LOAD_CANONICAL_REVIEW"){
    if(active.current||!ownerToken||(action!=="LOAD_CANONICAL_REVIEW"&&!reviewReceipt)||(action==="SAVE_CANONICAL_REVIEW"&&(!canonicalDigest||!confirmCanonical)))return;
    active.current=true;setBusy(true);setError("");setConfirmCanonical(false);
    if(action!=="SAVE_CANONICAL_REVIEW"){setCanonicalDigest("");setSavedCanonical("");setAnswerReview([]);setProfileReviewed(false);}
    try{
      const body=action==="LOAD_CANONICAL_REVIEW"?{action,approved:true}:action==="CANONICAL_REVIEW"?{action,approved:true,receipt:reviewReceipt}:{action,approved:true,receipt:reviewReceipt,digest:canonicalDigest,confirmReview:true};
      const res=await fetch("/api/automation/kernel/pilot",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json","x-application-owner-token":ownerToken},body:JSON.stringify(body)});
      const data=await res.json();
      if(!res.ok||data.reviewOnly!==true||!Array.isArray(data.answerReview)||typeof data.digest!=="string")throw new Error(data.error||"CRM review failed.");
      setAnswerReview(data.answerReview);setProfileReviewed(true);
      if(action==="CANONICAL_REVIEW")setCanonicalDigest(data.digest);
      if(data.saved===true){setCanonicalDigest("");setSavedCanonical("Owner review saved at "+new Date(data.reviewedAt).toLocaleString()+". Expires "+new Date(data.expiresAt).toLocaleString()+". No submission authorized.");}
    }catch(e){setError(e instanceof Error?e.message:"CRM review failed.");}
    finally{active.current=false;setBusy(false);}
  }
  async function reviewProfile(){
    if(active.current||!ownerToken||!reviewReceipt||!profile.trim())return;
    active.current=true;setBusy(true);setError("");setProfileReviewed(false);setCanonicalDigest("");setConfirmCanonical(false);setSavedCanonical("");
    try{
      const res=await fetch("/api/automation/kernel/pilot",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json","x-application-owner-token":ownerToken},body:JSON.stringify({action:"REVIEW_PROFILE",approved:true,receipt:reviewReceipt,profile})});
      const data=await res.json();
      if(!res.ok||data.reviewOnly!==true||!Array.isArray(data.answerReview))throw new Error(data.error||"Profile review failed.");
      setAnswerReview(data.answerReview);setProfileReviewed(true);
    }catch(e){setAnswerReview([]);setError(e instanceof Error?e.message:"Profile review failed.");}
    finally{active.current=false;setBusy(false);}
  }
  const active=useRef(false);
  async function checkOwner(){
    if(active.current||busy||!ownerToken)return;
    active.current=true;setBusy(true);setOwnerCheck("");setError("");
    try{
      const res=await fetch("/api/automation/kernel/pilot",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json","x-application-owner-token":ownerToken},body:JSON.stringify({action:"CHECK_OWNER_AUTH",approved:true})});
      const data=await res.json();
      if(!res.ok||data.authorized!==true||data.productionOnly!==true||data.providerCalled!==false||data.databaseCalled!==false){setOwnerCheck(res.status===403?"Authorization denied. Check the production URL and independent owner credential.":"Owner check failed. No successful acceptance recorded.");return;}
      setOwnerCheck("Owner authorization verified. No provider or database call.");
    }catch{setOwnerCheck("Owner check could not be verified.");}
    finally{active.current=false;setBusy(false);}
  }
  async function fixtureAction(action:"START_FIXTURE"|"REVIEW_FIXTURE"|"CLOSE_FIXTURE"){
    if(active.current||!ownerToken||(action==="START_FIXTURE"&&!approved))return;
    active.current=true;setBusy(true);setApproved(false);setError("");
    try{
      const res=await fetch("/api/automation/kernel/pilot",{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json","x-application-owner-token":ownerToken},body:JSON.stringify(action==="START_FIXTURE"?{action,approved:true}:{action,approved:true,token:fixture?.token})});
      const data=await res.json();
      setFixture((previous)=>({...data,...(!data.ok&&previous?.token?{token:previous.token,expiresAt:previous.expiresAt}:{})}));
    }catch{setError("Fixture connection interrupted. Check Kernel before retrying.");}
    finally{active.current=false;setBusy(false);}
  }
  const [target,setTarget]=useState<"pilot"|ApplicationTarget>("pilot");
  async function run(){
    if(active.current||(!approved&&target!=="everywhere")||!ownerToken)return;
    active.current=true;setBusy(true);setApproved(false);setError("");setResult(null);clearReview();
    try {
      const response=await fetch("/api/automation/kernel/pilot",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","x-application-owner-token":ownerToken},body:JSON.stringify(target==="pilot"?{action:"RUN_PILOT",approved:true}:target==="everywhere"?{action:"PREPARE_SYNTHETIC_REVIEW",approved:true}:{action:"DISCOVER_FORM",target,approved:true}),cache:"no-store"});
      const data=await response.json();
      if(Array.isArray(data.steps)){setResult(data);setAnswerReview(Array.isArray(data.answerReview)?data.answerReview:[]);setReviewReceipt(typeof data.reviewReceipt==="string"?data.reviewReceipt:"");}
      else setError(data.error||"Unexpected response. Review Kernel sessions before retrying.");
    }catch{setError("Connection interrupted. Check Kernel sessions before retrying.");}
    finally{active.current=false;setBusy(false);}
  }
  return <main className="max-w-3xl mx-auto space-y-5 p-6">
    <Link href="/fundraising" className="underline text-sm">Back to Funding</Link>
    <h1 className="text-2xl font-semibold">Kernel browser connection pilot</h1>
    <p className="text-sm text-gray-600">A single, headless browser opens the public example.com test page, verifies the response and is terminated. No credentials, persistent profiles, submissions, purchases or client information are used. The browser has a 60-second inactivity timeout.</p>
    <section className="rounded-lg border bg-white p-4 space-y-2">
      <label className="block text-sm">Application Agent owner credential<input className="block w-full rounded border p-2" type="password" autoComplete="off" spellCheck={false} value={ownerToken} onChange={e=>{setOwnerToken(e.target.value);setOwnerCheck("");setOwnerRevision(v=>v+1);setApproved(false);clearReview();}} disabled={busy} /></label>
      <p className="text-xs text-gray-500">Separate from the CRM login. Kept only in this open page. All browser tasks fail closed if the deployment has no independent owner credential configured.</p>
      <button type="button" disabled={busy||!ownerToken} onClick={()=>{setOwnerToken("");setOwnerCheck("");setOwnerRevision(v=>v+1);setApproved(false);clearReview();}} className="rounded border px-3 py-1 text-sm">Clear credential</button>
      <button type="button" disabled={busy||!ownerToken} onClick={()=>void checkOwner()} className="ml-2 rounded border px-3 py-1 text-sm disabled:opacity-40">Verify owner access (no browser cost)</button>
      {ownerCheck&&<p role="status" className="text-sm">{ownerCheck}</p>}
    </section>
    <PrivateDeckPanel key={ownerRevision} ownerToken={ownerToken} busy={busy} setBusy={setBusy}/>
    <section className="rounded-lg border bg-white p-4 space-y-3">
      <label className="block text-sm">Select test or application form<select className="ml-2 rounded border p-2" disabled={busy} value={target} onChange={e=>{setTarget(e.target.value as "pilot"|ApplicationTarget);setApproved(false);setResult(null);setError("");clearReview();}}><option value="pilot">Connection lifecycle test</option><option value="everywhere">Everywhere / PlacePulse (synthetic only)</option><option value="lvlup">LvlUp Ventures</option><option value="plusvc">Plus VC</option><option value="wamda">Wamda</option></select></label>
      <p className="text-sm text-gray-600">Application discovery reads visible field labels only. It never fills fields, signs in, uploads files or submits forms.</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={approved} disabled={busy} onChange={e=>setApproved(e.target.checked)}/>I approve one metered browser run for the selected task (not needed for the local synthetic review).</label>
      <button disabled={busy||(!approved&&target!=="everywhere")||!ownerToken} onClick={()=>void run()} className="rounded bg-brand-700 px-4 py-2 text-sm text-white disabled:opacity-40">{busy?"Running test…":target==="pilot"?"Run connection test":target==="everywhere"?"Prepare local review":"Inspect application form"}</button>
      <p className="text-xs text-gray-500">Production only. No automatic retries. Keep the page open until the result is displayed.</p>
    </section>
    <section className="rounded-lg border bg-white p-4 space-y-3">
      <h2 className="font-semibold">Application Agent: retained synthetic draft</h2>
      <p className="text-sm">Prepare a fixed local test form, then verify it in a second request and close its browser. No investor site, real data, upload or submission. The browser has a two-minute inactivity limit; the review ticket expires after two minutes.</p>
      <button disabled={busy||!approved||!ownerToken||!!fixture?.token} onClick={()=>void fixtureAction("START_FIXTURE")} className="rounded bg-brand-700 px-4 py-2 text-white disabled:opacity-40">Prepare synthetic draft</button>
      {fixture&&<div className="space-y-2 text-sm">
        {fixture.fields&&<dl>{Object.entries(fixture.fields).map(([k,v])=><div key={k}><dt className="font-medium">{k}</dt><dd>{v}</dd></div>)}</dl>}
        {fixture.expiresAt&&<p>Review before {new Date(fixture.expiresAt).toLocaleTimeString()}.</p>}
        {fixture.token&&<div className="flex gap-2"><button disabled={busy||!ownerToken} onClick={()=>void fixtureAction("REVIEW_FIXTURE")} className="border rounded p-2">Verify retained draft and close</button><button disabled={busy||!ownerToken} onClick={()=>void fixtureAction("CLOSE_FIXTURE")} className="border rounded p-2">Discard and close</button></div>}
        {fixture.verified&&<p>Readback verified in the same browser session.</p>}
        <p>Cleanup: {fixture.cleanup||"unknown"}</p>{fixture.error&&<p role="alert">{fixture.error}</p>}
      </div>}
    </section>
    <section className="rounded-lg border bg-white p-4 space-y-2 text-sm">
      <h2 className="font-semibold">Saved owner application review</h2>
      <button disabled={busy||!ownerToken} onClick={()=>void canonicalAction("LOAD_CANONICAL_REVIEW")} className="rounded border px-3 py-2 disabled:opacity-40">Resume latest synthetic Everywhere / PlacePulse review</button>
      {savedCanonical&&<><p role="status">{savedCanonical}</p><ul className="space-y-1">{answerReview.map((r,i)=><li key={i}>{r.label}: {r.status==="proposed"?r.value:"Manual review"}{r.source&&<span className="text-xs text-gray-500"> · {r.source}</span>}</li>)}</ul></>}
      <p className="text-xs text-gray-500">Encrypted review evidence only. A saved review does not preserve a browser, upload a deck, or permit submission.</p>
    </section>
    {error&&<p role="alert" className="rounded border p-3 text-red-700">{error}</p>}
    {result&&<section aria-live="polite" className="rounded-lg border bg-white p-4 space-y-2">
      <h2 className="font-semibold">{result.ok?(result.discovery?.target==="everywhere"?"Synthetic fields prepared (not an investor form)":result.discovery?"Application fields discovered":"Connection verified"):"Task not fully verified"}</h2>
      {result.steps.map(s=><div key={s.stage} className="border-t pt-2 text-sm"><strong>{s.stage}: {s.ok?"Passed":"Failed"}</strong> · {s.ms} ms {s.status?"· HTTP "+s.status:""}{s.detail&&<p>{s.detail}</p>}</div>)}
      <p className="text-sm">Cleanup: {result.cleanup} · Total: {result.totalMs} ms</p>
      {result.discovery&&<div className="space-y-2 text-sm"><h3 className="font-medium">{result.discovery.target==="everywhere"?"Synthetic fields":"Discovered fields"} ({result.discovery.fields.length})</h3><p>{result.discovery.verificationDetected?"Possible verification or login detected. Stop for human review.":"No verification detected in inspected content; this is not proof none exists."} Uninspected frames: {result.discovery.uninspectedFrames}.</p><p>Current visible fields only. Multi-step or embedded forms may need further inspection.</p><ul className="list-disc pl-5">{result.discovery.fields.map((field,i)=><li key={i}>{field.label} · {field.kind}{field.required?" · required":""}</li>)}</ul></div>}
      {reviewReceipt&&<div className="border-t pt-3 text-sm space-y-2">
        <h3 className="font-medium">Synthetic Everywhere / PlacePulse answer review</h3>
        <p>Review a private exact-label profile against the fixed local fixture. These are not verified investor fields. The discovery receipt expires after 15 minutes. This step makes no browser request, does not save your profile, and does not fill or submit the form.</p>
        <button disabled={busy||!ownerToken} onClick={()=>void canonicalAction("CANONICAL_REVIEW")} className="rounded border px-3 py-2 disabled:opacity-40">Propose answers from CRM facts</button>
        {canonicalDigest&&<div className="space-y-2"><label className="flex gap-2"><input type="checkbox" checked={confirmCanonical} disabled={busy} onChange={e=>setConfirmCanonical(e.target.checked)}/>I have reviewed these exact answers and approve saving this draft for later review only.</label><button disabled={busy||!confirmCanonical||!ownerToken} onClick={()=>void canonicalAction("SAVE_CANONICAL_REVIEW")} className="rounded border px-3 py-2 disabled:opacity-40">Save reviewed draft</button></div>}
        <label className="block">Owner-reviewed profile JSON<textarea className="block w-full rounded border p-2 font-mono text-xs" rows={7} maxLength={24000} disabled={busy} value={profile} onChange={e=>{setProfile(e.target.value);setProfileReviewed(false);setAnswerReview([]);setCanonicalDigest("");setConfirmCanonical(false);setSavedCanonical("");}} placeholder={'{"venture":"PLACEPULSE","target":"everywhere","entries":[{"label":"exact field label","kind":"text","value":"verified answer","source":"owner-reviewed source","verifiedAt":"ISO timestamp"}]}'}/></label>
        <div className="flex gap-2"><button disabled={busy||!ownerToken||!profile.trim()} onClick={()=>void reviewProfile()} className="rounded border px-3 py-2 disabled:opacity-40">Review profile only</button><button disabled={busy} onClick={()=>{setProfile("");setProfileReviewed(false);setAnswerReview([]);setCanonicalDigest("");setConfirmCanonical(false);setSavedCanonical("");}} className="rounded border px-3 py-2">Clear private profile</button></div>
        {profileReviewed&&<p role="status">Proposed answers are for owner review only, not approved for transmission.</p>}
        <ul className="space-y-2">{answerReview.map((r,i)=><li key={i} className="border-b pb-2"><strong>{r.label}</strong>{r.required?" (required)":""}: {r.status==="manual"?"Manual review":r.status==="proposed"?"Proposed answer":"Missing verified answer"}{r.status==="proposed"&&<><p className="whitespace-pre-wrap break-words">{r.value}</p><p className="text-xs text-gray-500">Source: {r.source} · Verified: {r.verifiedAt}</p></>}</li>)}</ul>
      </div>}
      {result.title&&<p className="text-sm">Verified page: {result.title}</p>}
      <p className="text-xs text-gray-500">Checked: {result.checkedAt}</p>
      {result.cleanup==="unconfirmed"&&<p className="text-sm text-red-700">Check the Kernel dashboard for any remaining pilot session before rerunning.</p>}
    </section>}
  </main>;
}
