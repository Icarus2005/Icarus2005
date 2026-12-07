"use client";
import {useRef,useState} from "react";
import Link from "next/link";
import type { KernelPilotResult, ApplicationTarget } from "@/lib/automation/kernelPilot";
export default function KernelPilotPage(){
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<KernelPilotResult|null>(null);
  const [error,setError]=useState("");
  const [approved,setApproved]=useState(false);
  // In-memory only: never persist the independent owner credential or include it in a URL.
  const [ownerToken,setOwnerToken]=useState("");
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
      <label className="block text-sm">Application Agent owner credential<input className="block w-full rounded border p-2" type="password" autoComplete="off" spellCheck={false} value={ownerToken} onChange={e=>{setOwnerToken(e.target.value);setApproved(false);clearReview();}} disabled={busy} /></label>
      <p className="text-xs text-gray-500">Separate from the CRM login. Kept only in this open page. All browser tasks fail closed if the deployment has no independent owner credential configured.</p>
      <button type="button" disabled={busy||!ownerToken} onClick={()=>{setOwnerToken("");setApproved(false);clearReview();}} className="rounded border px-3 py-1 text-sm">Clear credential</button>
    </section>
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
