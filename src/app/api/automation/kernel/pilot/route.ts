import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { boundedBody } from "@/lib/automation/privateDeck";
import { PILOT_ORIGIN, pilotAuthorized, applicationOwnerAuthorized, runKernelPilot, isApplicationTarget, type ApplicationTarget } from "@/lib/automation/kernelPilot";

import { startFixture, finishFixture, planPlacePulse, sealDiscoveryReview, openDiscoveryReview } from "@/lib/automation/applicationFixture";

import { canonicalReview, reviewDigest, encryptReview, decryptCurrentReview, reviewId, REVIEW_RETENTION_MS, syntheticReviewDiscovery, isSyntheticReviewDiscovery } from "@/lib/automation/applicationReview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const json = (value: unknown, status=200) => NextResponse.json(value,{status,headers:{"Cache-Control":"no-store"}});

export async function POST(req: NextRequest) {
  // A caller-supplied Origin is not proof of the deployment receiving the request.
  // Preview/shared databases must not accept production-only owner operations.
  if(new URL(req.url).origin!==PILOT_ORIGIN || (process.env.CONTEXT && process.env.CONTEXT!=="production"))
    return json({error:"Production deployment required."},403);
  // Fail closed even if the existing CRM middleware is disabled or bypassed.
  if (!pilotAuthorized(req.headers.get("authorization"), req.headers.get("origin"), process.env.CRM_ACCESS_PASSWORD))
    return json({error:"Authorized production CRM session required."},403);
  if (req.headers.get("sec-fetch-site") && req.headers.get("sec-fetch-site") !== "same-origin")
    return json({error:"Same-origin request required."},403);
  // A shared CRM login alone must never authorize a metered browser action.
  if (!applicationOwnerAuthorized(req.headers.get("x-application-owner-token"), process.env.CRM_APPLICATION_OWNER_TOKEN, process.env.CRM_ACCESS_PASSWORD))
    return json({error:"Separate Application Agent owner authorization required."},403);
  const ownerSecret = process.env.CRM_APPLICATION_OWNER_TOKEN!;
  try {
    // Bound raw bytes before buffering/decoding, including chunked requests.
    if(req.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")
      return json({error:"JSON request required."},415);
    const bytes=await boundedBody(req.body,80_000);
    if(!bytes)return json({error:"Invalid or oversized pilot request."},413);
    let input:string;
    try{input=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}catch{return json({error:"Invalid UTF-8 request."},400);}
    let target: ApplicationTarget | undefined;
    let payload: Record<string,unknown>;
    try {payload=JSON.parse(input);} catch {return json({error:"Invalid pilot request."},400);}
    if(!payload || typeof payload!=="object" || Array.isArray(payload) || payload.approved!==true) return json({error:"Explicit approval is required for each browser action."},400);
    delete payload.approved;
    // Verify runtime owner authentication without a database or provider call.
    if(payload.action==="CHECK_OWNER_AUTH" && Object.keys(payload).length===1)
      return json({authorized:true,productionOnly:true,providerCalled:false,databaseCalled:false});
    // No real browser discovery for the unverified venture/route combination.
    if(payload.action==="DISCOVER_FORM" && payload.target==="everywhere")return json({error:"Real route unverified. Use synthetic review only."},409);
    if(payload.action==="PREPARE_SYNTHETIC_REVIEW"){
      if(Object.keys(payload).length!==1)return json({error:"Invalid synthetic review request."},400);
      const discovery=syntheticReviewDiscovery();
      return json({ok:true,steps:[],totalMs:0,cleanup:"not-created",title:"Local synthetic fixture (not an investor form)",checkedAt:new Date().toISOString(),discovery,answerReview:planPlacePulse(discovery,undefined),reviewReceipt:sealDiscoveryReview(discovery,ownerSecret),reviewOnly:true});
    }
    // Owner-only persisted review of canonical CRM facts. No browser or external write.
    if(payload.action==="CANONICAL_REVIEW" || payload.action==="SAVE_CANONICAL_REVIEW") {
      const saving=payload.action==="SAVE_CANONICAL_REVIEW";
      if(Object.keys(payload).length!==(saving?4:2)||typeof payload.receipt!=="string"||
        (saving&&(payload.confirmReview!==true||typeof payload.digest!=="string")))
        return json({error:"Invalid canonical review request."},400);
      const discovery=openDiscoveryReview(payload.receipt,ownerSecret);
      const snapshot=discovery&&isSyntheticReviewDiscovery(discovery)&&canonicalReview(discovery);
      if(!snapshot)return json({error:"No safely mapped current discovery. Inspect the application again or review manually."},409);
      const digest=reviewDigest(snapshot);
      if(!saving)return json({answerReview:snapshot.rows,digest,reviewOnly:true});
      if(payload.digest!==digest)return json({error:"The review changed. Review the current answers again."},409);
      const id=reviewId(payload.receipt,digest);
      const now=new Date();
      const record=await prisma.applicationReview.upsert({
        where:{id},update:{},create:{id,target:snapshot.target,venture:snapshot.venture,digest,
          ciphertext:encryptReview(snapshot,ownerSecret,id),reviewedAt:now,expiresAt:new Date(now.getTime()+REVIEW_RETENTION_MS)}
      });
      if(record.expiresAt<=now || !isSyntheticReviewDiscovery(decryptCurrentReview(record.ciphertext,ownerSecret,id,digest)?.discovery))
        return json({error:"Saved review expired or invalid. Inspect again."},409);
      return json({answerReview:snapshot.rows,digest,reviewOnly:true,saved:true,reviewedAt:record.reviewedAt,expiresAt:record.expiresAt});
    }
    if(payload.action==="LOAD_CANONICAL_REVIEW") {
      if(Object.keys(payload).length!==1)return json({error:"Invalid load request."},400);
      const record=await prisma.applicationReview.findFirst({where:{target:"everywhere",venture:"PLACEPULSE",expiresAt:{gt:new Date()}},orderBy:[{reviewedAt:"desc"},{id:"desc"}]});
      const snapshot=record&&decryptCurrentReview(record.ciphertext,ownerSecret,record.id,record.digest);
      if(!record||!snapshot||!isSyntheticReviewDiscovery(snapshot.discovery))return json({error:"No current owner review. Inspect and review again."},404);
      return json({answerReview:snapshot.rows,digest:record.digest,reviewOnly:true,saved:true,reviewedAt:record.reviewedAt,expiresAt:record.expiresAt});
    }
    // Owner-only offline review: never contacts Kernel, stores profile data or mutates a form.
    if(payload.action==="REVIEW_PROFILE") {
      if(Object.keys(payload).length!==3||typeof payload.profile!=="string"||payload.profile.length>24_000) return json({error:"Invalid review profile."},400);
      const discovery=openDiscoveryReview(payload.receipt,ownerSecret);
      if(!discovery||!isSyntheticReviewDiscovery(discovery)) return json({error:"Synthetic receipt invalid or expired."},409);
      try {
        const profile=JSON.parse(payload.profile);
        if(profile?.venture!=="PLACEPULSE"||profile?.target!=="everywhere"||!Array.isArray(profile.entries)||profile.entries.length>80)throw new Error();
      }catch{return json({error:"Provide an explicit PlacePulse / Everywhere profile with at most 80 entries."},400);}
      return json({answerReview:planPlacePulse(discovery,payload.profile),reviewOnly:true});
    }
    if(bytes.length>800) return json({error:"Invalid pilot request."},400);
    const key = process.env.KERNEL_API_KEY?.trim();
    if (!key) return json({error:"KERNEL_API_KEY is not available in the function runtime."},503);
    if (payload.action==="START_FIXTURE" || payload.action==="REVIEW_FIXTURE" || payload.action==="CLOSE_FIXTURE") {
      const start=payload.action==="START_FIXTURE";
      if(Object.keys(payload).length!==(start?1:2)||(!start&&typeof payload.token!=="string"))return json({error:"Invalid fixture request."},400);
      const secret=key+"\0"+process.env.CRM_ACCESS_PASSWORD+"\0"+ownerSecret;
      const result=await prisma.$transaction(async tx=>{
        const [lock]=await tx.$queryRaw<{acquired:boolean}[]>`SELECT pg_try_advisory_xact_lock(931024772::bigint) AS acquired`;
        if(!lock?.acquired)return null;
        return start?startFixture(key,secret):finishFixture(key,secret,payload.token,payload.action==="REVIEW_FIXTURE");
      },{timeout:28000,maxWait:1000});
      if(!result)return json({error:"A browser task is already running."},409);
      return json(result,result.ok?200:502);
    }
    if(payload.action==="RUN_PILOT" && Object.keys(payload).length===1) target=undefined;
    else if(payload.action==="DISCOVER_FORM" && Object.keys(payload).length===2 && isApplicationTarget(payload.target)) target=payload.target;
    else return json({error:"Only fixed lifecycle or allowlisted form discovery is supported."},400);
    const result = await prisma.$transaction(async tx=>{
      const [lock] = await tx.$queryRaw<{acquired:boolean}[]>`SELECT pg_try_advisory_xact_lock(931024772::bigint) AS acquired`;
      if (!lock?.acquired) return null;
      return runKernelPilot(key,fetch,target);
    },{timeout:28000,maxWait:1000});
    if (!result) return json({error:"A pilot is already running. Review its result before another test."},409);
    return json(result,result.ok?200:502);
  } catch {
    return json({error:"Pilot could not complete. Do not retry until you have checked the Kernel sessions dashboard."},503);
  }
}
