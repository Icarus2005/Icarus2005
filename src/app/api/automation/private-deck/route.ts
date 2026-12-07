import {NextRequest,NextResponse} from "next/server";
import {prisma} from "@/lib/prisma";
import {pilotAuthorized,applicationOwnerAuthorized} from "@/lib/automation/kernelPilot";
import {parseDeckApproval,sealDeck,openDeck,boundedBody,type PrivateDeck} from "@/lib/automation/privateDeck";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
export async function POST(req:NextRequest){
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
    if(action==="REVIEW"){
      const record=await prisma.privateInvestorDeck.findUnique({where:{id:approval.id}});
      if(!openDeck(record as PrivateDeck|null,approval,approval,secret!))return json({error:"Approved private object unavailable or invalid."},409);
      // This is review metadata, not consent to attach or submit.
      return json({binding:approval,verified:true,externalAttachmentReady:false});
    }
    if(action==="READ"){
      const input=await boundedBody(req.body,1000);
      const reviewed=input&&parseDeckApproval(input.toString("utf8"));
      if(!reviewed)return json({error:"Exact reviewed object binding required."},400);
      const record=await prisma.privateInvestorDeck.findUnique({where:{id:approval.id}});
      const bytes=openDeck(record as PrivateDeck|null,approval,reviewed,secret!);
      if(!bytes)return json({error:"Reviewed object failed identity or integrity verification."},409);
      return new NextResponse(new Uint8Array(bytes),{headers:{"Content-Type":"application/pdf","Content-Disposition":"attachment; filename=\"BrandSprk_Investor_Teaser_V07_Outbound.pdf\"","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
    }
    return json({error:"Unsupported document operation."},400);
  }catch{return json({error:"Private document operation failed closed."},503);}
}
