import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { FUNDRAISING_ROUNDS } from "../fundraising/rules";
import type { FormDiscovery } from "./kernelPilot";

export const REVIEW_RETENTION_MS = 24 * 60 * 60_000;
const normalize = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
type Venture = "PLACEPULSE" | "BRANDSPRK";
type FactKey = "name" | "website" | "targetUsd";
type Row = { label:string; kind:string; required:boolean; status:"proposed"|"missing"|"manual"; value?:string; source?:string };
const SOURCE = "CRM fundraising round configuration (founder-approved round target)";
export function canonicalProfile(venture: Venture) {
  const round=FUNDRAISING_ROUNDS[venture==="PLACEPULSE"?"placepulse-preseed-2026":"brandsprk-preseed-2026"];
  // Only existing CRM facts. No financial performance, legal entity, valuation,
  // founder identity or consent is inferred. Unverified facts stay unset.
  return {venture, name:round.label, website:new URL(round.briefingUrl).origin+"/", targetUsd:String(round.targetUsd), source:SOURCE};
}
// Exact allowlist for the first route. These are candidate label aliases, not
// evidence that the real form contains them. Ambiguous company names and
// currency-unspecified funding amounts are deliberately not mapped.
const allowed: ReadonlyArray<readonly [string,string,FactKey]> = [
  ["venture name","text","name"],["startup name","text","name"],
  ["product name","text","name"],["website","url","website"],
  ["startup website","url","website"],["fundraising target (usd)","number","targetUsd"],
  ["amount raising (usd)","number","targetUsd"],
];
export function canonicalReview(discovery:FormDiscovery) {
  if(discovery.target!=="everywhere"||discovery.status!==200||discovery.verificationDetected||discovery.uninspectedFrames!==0||!discovery.fields.length||discovery.fields.length>80) return null;
  const facts=canonicalProfile("PLACEPULSE");
  const rows:Row[]=discovery.fields.map(f=>{
    const label=normalize(f.label), row={label:f.label,kind:f.kind,required:f.required};
    if(discovery.fields.filter(x=>normalize(x.label)===label).length!==1) return {...row,status:"manual"};
    const map=allowed.find(([l,k])=>l===label&&k===f.kind);
    if(!map) return {...row,status:"manual"};
    return {...row,status:"proposed",value:facts[map[2]],source:facts.source};
  });
  if(!rows.some(r=>r.status==="proposed")) return null;
  return {version:1 as const,target:"everywhere" as const,venture:"PLACEPULSE" as const,discovery,rows};
}
type Snapshot=NonNullable<ReturnType<typeof canonicalReview>>;
export function reviewDigest(snapshot:Snapshot) {
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}
function encryptionKey(secret:string) {
  return createHash("sha256").update("arqone-owner-application-review-v1\0"+secret).digest();
}
export function encryptReview(snapshot:Snapshot,secret:string,id:string) {
  if(!secret)throw new Error("Missing owner key");
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",encryptionKey(secret),iv);
  cipher.setAAD(Buffer.from(id));
  const data=Buffer.concat([cipher.update(JSON.stringify(snapshot),"utf8"),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString("base64url");
}
export function decryptCurrentReview(value:string,secret:string,id:string,digest:string):Snapshot|null {
  if(!secret||value.length>200_000)return null;
  try {
    const b=Buffer.from(value,"base64url"),decipher=createDecipheriv("aes-256-gcm",encryptionKey(secret),b.subarray(0,12));
    decipher.setAAD(Buffer.from(id));decipher.setAuthTag(b.subarray(12,28));
    const decoded=JSON.parse(Buffer.concat([decipher.update(b.subarray(28)),decipher.final()]).toString("utf8"));
    const current=canonicalReview(decoded.discovery);
    // Refuse altered, outdated or cross-route facts, even with a valid stored ciphertext.
    if(!current||reviewDigest(current)!==digest||JSON.stringify(decoded)!==JSON.stringify(current))return null;
    return current;
  }catch{return null;}
}
export function reviewId(receipt:string,digest:string) {
  return createHash("sha256").update("arqone-review-v1\0"+receipt+"\0"+digest).digest("hex");
}

// A local review fixture, not evidence of any real investor fields.
export function syntheticReviewDiscovery():FormDiscovery { return {target:"everywhere",status:200,verificationDetected:false,uninspectedFrames:0,fields:[{label:"Startup name",kind:"text",required:true},{label:"Website",kind:"url",required:true},{label:"Fundraising target (USD)",kind:"number",required:true},{label:"MRR",kind:"number",required:true},{label:"Consent",kind:"checkbox",required:true},{label:"Deck",kind:"file",required:true}]}; }
export function isSyntheticReviewDiscovery(d:FormDiscovery|null|undefined){return !!d&&JSON.stringify(d)===JSON.stringify(syntheticReviewDiscovery());}
