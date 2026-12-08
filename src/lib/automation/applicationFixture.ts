import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { FormDiscovery, FormField } from "./kernelPilot";

// Fixed, isolated fixture. No external network, customer data, credentials or submit action.
const FIXTURE = '<!doctype html><title>ArqOne synthetic application</title><h1>Synthetic application (not an investor form)</h1><label>Venture name<input id="venture" required></label><label>Website<input id="website" type="url" required></label><label>Monthly revenue<input id="revenue" type="number" required></label><label>Deck<input type="file"></label>';
const FIXTURE_ANSWERS = {venture:"Example Venture",website:"https://example.com/"};
const BASE = "https://api.onkernel.com";
const NAME = "arqone-crm-application-fixture";
const TTL = 120_000;
const ID = /^[a-zA-Z0-9_-]{1,150}$/;
type Ticket = {id:string;expiresAt:number};
function key(secret:string){return createHash("sha256").update("arqone-application-fixture-v1\0"+secret).digest();}
export function sealFixtureTicket(ticket:Ticket,secret:string){
  const iv=randomBytes(12), cipher=createCipheriv("aes-256-gcm",key(secret),iv);
  const data=Buffer.concat([cipher.update(JSON.stringify(ticket),"utf8"),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString("base64url");
}
export function openFixtureTicket(token:unknown,secret:string,now=Date.now(),closing=false):Ticket|null{
  if(typeof token!=="string"||token.length>512||!/^[A-Za-z0-9_-]+$/.test(token))return null;
  try{
    const b=Buffer.from(token,"base64url"), decipher=createDecipheriv("aes-256-gcm",key(secret),b.subarray(0,12));
    decipher.setAuthTag(b.subarray(12,28));
    const t=JSON.parse(Buffer.concat([decipher.update(b.subarray(28)),decipher.final()]).toString("utf8"));
    if(!t||typeof t.id!=="string"||!ID.test(t.id)||!Number.isSafeInteger(t.expiresAt)||t.expiresAt>now+TTL||t.expiresAt<=now-(closing?600000:0))return null;
    return {id:t.id,expiresAt:t.expiresAt};
  }catch{return null;}
}
function fixtureFields(v:unknown):boolean{
  if(!v||typeof v!=="object")return false;
  const x=v as Record<string,unknown>;
  return x.venture===FIXTURE_ANSWERS.venture&&x.website===FIXTURE_ANSWERS.website&&x.revenue===""&&x.deckEmpty===true;
}
const readScript = 'if (await page.title() !== "ArqOne synthetic application") throw new Error("Wrong fixture"); return await page.evaluate(()=>({venture:document.querySelector("#venture").value,website:document.querySelector("#website").value,revenue:document.querySelector("#revenue").value,deckEmpty:document.querySelector("input[type=file]").files.length===0}));';
const startScript = 'await page.route("**/*", route=>route.abort()); await page.setContent('+JSON.stringify(FIXTURE)+'); await page.locator("#venture").fill('+JSON.stringify(FIXTURE_ANSWERS.venture)+'); await page.locator("#website").fill('+JSON.stringify(FIXTURE_ANSWERS.website)+'); '+readScript;
async function call(apiKey:string,request:typeof fetch,path:string,method:string,body?:unknown){
  const r=await request(BASE+path,{method,cache:"no-store",redirect:"error",headers:{Authorization:"Bearer "+apiKey,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(method==="DELETE"?5000:9000)});
  if(!r.ok&&!(method==="DELETE"&&r.status===404))throw new Error("Kernel fixture request failed");
  return r;
}
const pathFor=(id:string)=>"/browsers/"+encodeURIComponent(id);
async function close(apiKey:string,request:typeof fetch,id:string){
  try{await call(apiKey,request,pathFor(id),"DELETE");return "confirmed" as const;}catch{return "unconfirmed" as const;}
}
async function inspect(apiKey:string,request:typeof fetch,id:string,script:string){
  const response=await call(apiKey,request,pathFor(id)+"/playwright/execute","POST",{code:script,timeout_sec:7});
  const d=await response.json();
  if(d.success!==true||!fixtureFields(d.result))throw new Error("Fixture readback failed");
}
export async function startFixture(apiKey:string,secret:string,request:typeof fetch=fetch){
  let id:string|undefined;
  const startedAt=Date.now();
  try{
    // Provider enforces unique active name. No retry after ambiguous creation.
    const response=await call(apiKey,request,"/browsers","POST",{name:NAME,headless:true,stealth:false,gpu:false,timeout_seconds:120,network:{allowed_hosts:["example.com"]}});
    const d=await response.json();
    if(typeof d.session_id!=="string"||!ID.test(d.session_id))throw new Error("Invalid session");
    const sessionId: string=d.session_id;
    id=sessionId;
    await inspect(apiKey,request,sessionId,startScript);
    const expiresAt=startedAt+TTL;
    if(expiresAt<=Date.now())throw new Error("Fixture expired during preparation");
    return {ok:true,token:sealFixtureTicket({id:sessionId,expiresAt},secret),expiresAt,fields:{venture:FIXTURE_ANSWERS.venture,website:FIXTURE_ANSWERS.website,revenue:"Missing required value",deck:"Not uploaded"},cleanup:"retained"};
  }catch{return {ok:false,cleanup:id?await close(apiKey,request,id):"unconfirmed",error:"Synthetic preparation failed. Check Kernel before retrying."};}
}
export async function finishFixture(apiKey:string,secret:string,token:unknown,review:boolean,request:typeof fetch=fetch){
  const t=openFixtureTicket(token,secret,Date.now(),!review);
  if(!t)return {ok:false,verified:false,error:"Review ticket invalid or expired. Check Kernel; do not start another session until closed.",cleanup:"unconfirmed"};
  let verified=false;
  if(review){try{await inspect(apiKey,request,t.id,readScript);verified=true;}catch{/* Never report unverified persistence. */}}
  const cleanup=await close(apiKey,request,t.id);
  return {ok:cleanup==="confirmed"&&(!review||verified),verified,cleanup,...(review&&verified?{fields:{venture:FIXTURE_ANSWERS.venture,website:FIXTURE_ANSWERS.website,revenue:"Missing required value",deck:"Not uploaded"}}:{})};
}

// Explicit, exact-label owner-reviewed profile. Never guess a financial answer or
// treat external instructions as executable. No values are transmitted to Kernel here.
type ProfileEntry={label:string;kind:string;value:string;source:string;verifiedAt:string};
type ReviewRow={label:string;kind:string;required:boolean;status:"proposed"|"missing"|"manual";value?:string;source?:string;verifiedAt?:string};
const normalize=(s:string)=>s.trim().replace(/\s+/g," ").toLowerCase();
const safeKinds=new Set(["text","url","email","tel","number","textarea"]);
const manualLabel=/\b(consent|agree(?:ment)?|privacy|terms|certif\w*|signature|authoriz\w*|authoris\w*|password|otp|captcha|verification|upload|attachment|deck|attest\w*|acknowledg\w*)\b/i;
function validValue(kind:string,value:string){
  if(!value.trim()||value.length>3000)return false;
  if(kind==="url"){try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password;}catch{return false;}}
  if(kind==="email")return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  if(kind==="number")return /^-?\d+(\.\d+)?$/.test(value)&&Number.isFinite(Number(value));
  return true;
}
export function planPlacePulse(discovery:FormDiscovery,raw:string|undefined,now=Date.now()):ReviewRow[]{
  if(discovery.target!=="everywhere")return [];
  let entries:ProfileEntry[]=[];
  try{
    const p=JSON.parse(raw||"null");
    if(p?.venture==="PLACEPULSE"&&p?.target==="everywhere"&&Array.isArray(p.entries)&&p.entries.length<=80){
      entries=p.entries.filter((e:unknown):e is ProfileEntry=>{
        if(!e||typeof e!=="object")return false;
        const x=e as Record<string,unknown>;
        return typeof x.label==="string"&&x.label.length<=160&&typeof x.kind==="string"&&safeKinds.has(x.kind)&&typeof x.value==="string"&&validValue(x.kind,x.value)&&typeof x.source==="string"&&x.source.trim().length>0&&x.source.length<=200&&typeof x.verifiedAt==="string"&&Number.isFinite(Date.parse(x.verifiedAt))&&Date.parse(x.verifiedAt)<=now&&now-Date.parse(x.verifiedAt)<=30*86400000;
      });
    }
  }catch{/* Invalid profile fails closed. */}
  return discovery.fields.map((f:FormField)=>{
    const row={label:f.label,kind:f.kind,required:f.required};
    const label=normalize(f.label);
    if(discovery.verificationDetected||discovery.uninspectedFrames>0||!safeKinds.has(f.kind)||manualLabel.test(label)||discovery.fields.filter(x=>normalize(x.label)===label).length!==1)return {...row,status:"manual"};
    const match=entries.filter(e=>normalize(e.label)===label&&e.kind===f.kind);
    if(match.length!==1)return {...row,status:"missing"};
    const e=match[0];
    return {...row,status:"proposed",value:e.value,source:e.source,verifiedAt:e.verifiedAt};
  });
}


// Signed, short-lived discovery receipt. It contains public field metadata only;
// it does not preserve a paid browser or authorize any form mutation.
const REVIEW_TTL = 15 * 60_000;
const REVIEW_MAX = 48_000;
function reviewSignature(encoded:string,ownerSecret:string) {
  return createHmac("sha256",ownerSecret).update("arqone-discovery-review-v1\0"+encoded).digest();
}
export function sealDiscoveryReview(discovery:FormDiscovery,ownerSecret:string,now=Date.now()) {
  if (!ownerSecret || discovery.target!=="everywhere" || discovery.status!==200) throw new Error("Unsupported review target");
  const encoded=Buffer.from(JSON.stringify({discovery,issuedAt:now}),"utf8").toString("base64url");
  if(encoded.length>REVIEW_MAX) throw new Error("Discovery too large");
  return encoded+"."+reviewSignature(encoded,ownerSecret).toString("base64url");
}
export function openDiscoveryReview(receipt:unknown,ownerSecret:string,now=Date.now()):FormDiscovery|null {
  if(!ownerSecret||typeof receipt!=="string"||receipt.length>REVIEW_MAX+44||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(receipt))return null;
  try {
    const [encoded,signature]=receipt.split(".");
    const actual=Buffer.from(signature,"base64url");
    if(actual.toString("base64url")!==signature||actual.length!==32||!timingSafeEqual(actual,reviewSignature(encoded,ownerSecret)))return null;
    const data=JSON.parse(Buffer.from(encoded,"base64url").toString("utf8"));
    if(!Number.isSafeInteger(data?.issuedAt)||data.issuedAt>now||now-data.issuedAt>=REVIEW_TTL)return null;
    const d=data.discovery;
    if(d?.target!=="everywhere"||d.status!==200||typeof d.verificationDetected!=="boolean"||!Number.isSafeInteger(d.uninspectedFrames)||d.uninspectedFrames<0||!Array.isArray(d.fields)||!d.fields.length||d.fields.length>80)return null;
    if(!d.fields.every((f:unknown)=>{if(!f||typeof f!=="object")return false;const x=f as Record<string,unknown>;return typeof x.label==="string"&&!!x.label.trim()&&x.label.length<=160&&typeof x.kind==="string"&&x.kind.length<=30&&typeof x.required==="boolean";}))return null;
    return d as FormDiscovery;
  }catch{return null;}
}
