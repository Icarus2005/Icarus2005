import {NextRequest,NextResponse} from "next/server";
import {createHash,createHmac,randomBytes,timingSafeEqual} from "node:crypto";
import {prisma} from "@/lib/prisma";
import {PILOT_ORIGIN,pilotAuthorized,applicationOwnerAuthorized} from "@/lib/automation/kernelPilot";
import {parseDeckApproval,sealDeck,openDeck,boundedBody,type PrivateDeck,type DeckBinding} from "@/lib/automation/privateDeck";

import {canonicalProfile} from "@/lib/automation/applicationReview";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});

// Internal document review only: not an external attachment or submission approval.
const REVIEW_TARGET="brandsprk-internal-packet";
const REVIEW_VENTURE="BRANDSPRK";
const REVIEW_TTL=15*60_000;
// This is an internal preparation packet, not a real investor form or an
// approved external route. The canonical CRM facts and immutable attachment
// identity are reviewed together. Changes to either invalidate prior review.
const packetFor=(binding:DeckBinding)=>({
  version:1,mode:"internal-only",profile:canonicalProfile("BRANDSPRK"),
  attachment:binding,route:null,externalAttachmentReady:false,submissionAuthorized:false
});
const bindingDigest=(binding:DeckBinding)=>createHash("sha256").update(JSON.stringify(packetFor(binding))).digest("hex");
const reviewProof=(id:string,digest:string,expiresAt:number,secret:string)=>createHmac("sha256",secret).update(JSON.stringify(["arqone-internal-packet-review-v1",REVIEW_TARGET,REVIEW_VENTURE,id,digest,expiresAt])).digest("hex");
function verifiedReceipt(raw:unknown,approval:DeckBinding,secret:string,now:number){
  if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
  const p=raw as Record<string,unknown>;
  if(Object.keys(p).length!==4||typeof p.id!=="string"||!/^[a-f0-9]{32}$/.test(p.id)||
    typeof p.digest!=="string"||p.digest!==bindingDigest(approval)||typeof p.expiresAt!=="number"||
    !Number.isSafeInteger(p.expiresAt)||p.expiresAt<=now||p.expiresAt>now+REVIEW_TTL||
    typeof p.proof!=="string"||!/^[a-f0-9]{64}$/.test(p.proof))return null;
  const expected=reviewProof(p.id,p.digest,p.expiresAt,secret);
  if(!timingSafeEqual(Buffer.from(p.proof,"hex"),Buffer.from(expected,"hex")))return null;
  return {id:p.id,digest:p.digest,expiresAt:p.expiresAt,proof:p.proof};
}

export async function POST(req:NextRequest){
  // A caller-supplied Origin is not proof of the deployment receiving the request.
  // Preview/shared databases must not accept production-only owner operations.
  if(new URL(req.url).origin!==PILOT_ORIGIN || (process.env.CONTEXT && process.env.CONTEXT!=="production"))
    return json({error:"Production deployment required."},403);
  const secret=process.env.CRM_APPLICATION_OWNER_TOKEN;
  if(!pilotAuthorized(req.headers.get("authorization"),req.headers.get("origin"),process.env.CRM_ACCESS_PASSWORD)||
     !applicationOwnerAuthorized(req.headers.get("x-application-owner-token"),secret,process.env.CRM_ACCESS_PASSWORD)||
     (req.headers.get("sec-fetch-site")&&req.headers.get("sec-fetch-site")!=="same-origin"))
    return json({error:"Independent same-origin owner authorization required."},403);
  // The exact approved outbound object must be pinned outside the public repository.
  // Missing configuration never makes an older file or arbitrary V07 eligible.
  const approval=parseDeckApproval(process.env.CRM_BRANDSPRK_OUTBOUND_APPROVAL);
  if(!approval)return json({error:"No exact outbound document approval configured."},503);
  try{
    const action=req.headers.get("x-crm-document-action");
    if(action==="INGEST"){
      if(req.headers.get("content-type")!=="application/pdf")return json({error:"Approved PDF required."},415);
      const bytes=await boundedBody(req.body,approval.bytes);
      const sealed=bytes&&sealDeck(bytes,approval,secret!);
      if(!sealed)return json({error:"Bytes do not match approved outbound object."},409);
      // No update or replacement even when a caller retries.
      const record=await prisma.privateInvestorDeck.upsert({where:{id:approval.id},create:sealed,update:{}});
      if(!openDeck(record as PrivateDeck,approval,approval,secret!))return json({error:"Existing object failed integrity readback."},409);
      return json({stored:true,verified:true,binding:approval,externalAttachmentReady:false});
    }
    if(action==="RESUME_REVIEW"){
      // Restore only an unexpired, confirmed internal review of the currently
      // pinned immutable object. Reloading never extends its original deadline.
      const record=await prisma.privateInvestorDeck.findUnique({where:{id:approval.id}});
      if(!openDeck(record as PrivateDeck|null,approval,approval,secret!))return json({error:"Approved private object unavailable or invalid."},409);
      const now=Date.now();
      const review=await prisma.applicationReview.findFirst({
        where:{target:REVIEW_TARGET,venture:REVIEW_VENTURE,digest:bindingDigest(approval),expiresAt:{gt:new Date(now)}},
        orderBy:[{reviewedAt:"desc"},{id:"desc"}]
      });
      const receipt=review&&verifiedReceipt({id:review.id,digest:review.digest,expiresAt:review.expiresAt.getTime(),proof:review.ciphertext},approval,secret!,Date.now());
      if(!review||review.target!==REVIEW_TARGET||review.venture!==REVIEW_VENTURE||!receipt)
        return json({error:"No current confirmed owner document review."},409);
      return json({binding:approval,packet:packetFor(approval),receipt,verified:true,reviewSaved:true,externalAttachmentReady:false});
    }
    if(action==="REVIEW"){
      const record=await prisma.privateInvestorDeck.findUnique({where:{id:approval.id}});
      if(!openDeck(record as PrivateDeck|null,approval,approval,secret!))return json({error:"Approved private object unavailable or invalid."},409);
      // A short-lived, signed challenge binds the owner review to these exact verified bytes.
      const id=randomBytes(16).toString("hex"),digest=bindingDigest(approval),expiresAt=Date.now()+REVIEW_TTL;
      const receipt={id,digest,expiresAt,proof:reviewProof(id,digest,expiresAt,secret!)};
      return json({binding:approval,packet:packetFor(approval),receipt,verified:true,externalAttachmentReady:false});
    }
    if(action==="CONFIRM_REVIEW"||action==="READ"){
      const input=await boundedBody(req.body,2000);
      let request:Record<string,unknown>;
      try{request=JSON.parse(input?.toString("utf8")??"");}catch{return json({error:"Invalid document review request."},400);}
      if(!request||typeof request!=="object"||Array.isArray(request))return json({error:"Invalid document review request."},400);
      const confirming=action==="CONFIRM_REVIEW";
      if(Object.keys(request).length!==(confirming?2:1)||(confirming&&request.confirmReview!==true))
        return json({error:"Explicit internal document review confirmation required."},400);
      const receipt=verifiedReceipt(request.receipt,approval,secret!,Date.now());
      if(!receipt)return json({error:"Document review expired, changed or invalid."},409);
      const record=await prisma.privateInvestorDeck.findUnique({where:{id:approval.id}});
      const bytes=openDeck(record as PrivateDeck|null,approval,approval,secret!);
      if(!bytes)return json({error:"Reviewed object failed identity or integrity verification."},409);
      // Persist only a signed opaque proof, not a document URL or unencrypted profile.
      // Immutable upsert makes repeating the same confirmation idempotent.
      const review=confirming?await prisma.applicationReview.upsert({where:{id:receipt.id},update:{},
        create:{id:receipt.id,target:REVIEW_TARGET,venture:REVIEW_VENTURE,digest:receipt.digest,
          ciphertext:receipt.proof,expiresAt:new Date(receipt.expiresAt)}}):
        await prisma.applicationReview.findUnique({where:{id:receipt.id}});
      if(!review||review.target!==REVIEW_TARGET||review.venture!==REVIEW_VENTURE||
        review.digest!==receipt.digest||review.ciphertext!==receipt.proof||
        review.expiresAt.getTime()!==receipt.expiresAt||review.expiresAt.getTime()<=Date.now())
        return json({error:"No current confirmed owner document review."},409);
      if(confirming)return json({binding:approval,packet:packetFor(approval),receipt,verified:true,reviewSaved:true,externalAttachmentReady:false});
      return new NextResponse(new Uint8Array(bytes),{headers:{"Content-Type":"application/pdf","Content-Disposition":"attachment; filename=\"BrandSprk_Investor_Teaser_V07_Outbound.pdf\"","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
    }
    return json({error:"Unsupported document operation."},400);
  }catch{return json({error:"Private document operation failed closed."},503);}
}
