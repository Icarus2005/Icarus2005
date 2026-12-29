import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as crypto from "node:crypto";
import ts from "typescript";
import * as privateDeck from "../src/lib/automation/privateDeck";
import * as kernelPilot from "../src/lib/automation/kernelPilot";
import * as applicationReview from "../src/lib/automation/applicationReview";

// Exercise the actual route with in-memory Prisma and Web API doubles. No production
// credentials, database, investor bytes, browser or network are involved.
function fixture(){
  const pdf="%PDF-synthetic review document";
  const bytes=Buffer.from(pdf);
  const binding={id:"synthetic-deck-object-1",version:"BrandSprk-V07-outbound",sha256:crypto.createHash("sha256").update(bytes).digest("hex"),bytes:bytes.length};
  const owner="synthetic_owner_token_only_0123456789",shared="synthetic-shared-password";
  const env={CONTEXT:"production",CRM_APPLICATION_OWNER_TOKEN:owner,CRM_ACCESS_PASSWORD:shared,CRM_BRANDSPRK_OUTBOUND_APPROVAL:JSON.stringify(binding)};
  const decks=new Map<string,any>(),reviews=new Map<string,any>();
  const profile={...applicationReview.canonicalProfile("BRANDSPRK")};
  const model=(records:Map<string,any>)=>({
    findUnique:async({where}:{where:{id:string}})=>records.get(where.id)??null,
    findFirst:async({where}:{where:{target:string;venture:string;digest:string;expiresAt:{gt:Date}}})=>[...records.values()].filter(r=>r.target===where.target&&r.venture===where.venture&&r.digest===where.digest&&r.expiresAt>where.expiresAt.gt).sort((a,b)=>b.expiresAt.getTime()-a.expiresAt.getTime())[0]??null,
    upsert:async({where,create}:{where:{id:string};create:any})=>{if(!records.has(where.id))records.set(where.id,create);return records.get(where.id);}
  });
  const prisma={privateInvestorDeck:model(decks),applicationReview:model(reviews)};
  class NextResponse extends Response {
    static json(data:unknown,init?:ResponseInit){return new NextResponse(JSON.stringify(data),init);}
  }
  const source=readFileSync("src/app/api/automation/private-deck/route.ts","utf8");
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const modules:Record<string,unknown>={"next/server":{NextResponse},"node:crypto":crypto,"@/lib/prisma":{prisma},"@/lib/automation/kernelPilot":kernelPilot,"@/lib/automation/privateDeck":privateDeck,"@/lib/automation/applicationReview":{canonicalProfile:()=>({...profile})}};
  const exports:Record<string,any>={};
  new Function("require","exports","process",compiled)((name:string)=>{if(!(name in modules))throw Error("Unexpected dependency: "+name);return modules[name];},exports,{env});
  async function call(action:string,body?:string,override:Record<string,string>={},requestOrigin=kernelPilot.PILOT_ORIGIN){
    return exports.POST(new Request(requestOrigin+"/api/automation/private-deck",{method:"POST",headers:{
      authorization:"Basic "+Buffer.from("crm:"+shared).toString("base64"),origin:kernelPilot.PILOT_ORIGIN,
      "sec-fetch-site":"same-origin","x-application-owner-token":owner,"x-crm-document-action":action,
      "content-type":action==="INGEST"?"application/pdf":"application/json",...override},body}));
  }
  return {pdf,binding,env,decks,reviews,call,profile};
}
test("document retrieval requires explicit persisted review and reverified immutable bytes",async()=>{
  const f=fixture();
  assert.equal((await f.call("INGEST",f.pdf)).status,200);
  const pending=await (await f.call("REVIEW")).json();
  assert.equal(pending.externalAttachmentReady,false);
  const read=JSON.stringify({receipt:pending.receipt});
  assert.equal((await f.call("READ",read)).status,409);
  assert.equal((await f.call("CONFIRM_REVIEW",JSON.stringify({receipt:pending.receipt,confirmReview:false}))).status,400);
  const confirm=JSON.stringify({receipt:pending.receipt,confirmReview:true});
  assert.equal((await f.call("CONFIRM_REVIEW",confirm)).status,200);
  assert.equal((await f.call("CONFIRM_REVIEW",confirm)).status,200);
  assert.equal(f.reviews.size,1);
  const result=await f.call("READ",read);
  assert.equal(result.status,200);
  assert.equal(result.headers.get("cache-control"),"private, no-store");
  assert.equal(await result.text(),f.pdf);
  assert.equal((await f.call("READ",JSON.stringify(f.binding))).status,400);
  assert.equal((await f.call("READ",read,{"x-application-owner-token":"invalid"})).status,403);
  assert.equal((await f.call("READ",read,{origin:"https://example.test"})).status,403);
  const stored=f.decks.get(f.binding.id);
  f.decks.set(f.binding.id,{...stored,ciphertext:stored.ciphertext.slice(0,-8)});
  assert.equal((await f.call("READ",read)).status,409);
});
test("review rejects altered receipt, expired receipt and newly pinned same-label deck",async()=>{
  const f=fixture();
  assert.equal((await f.call("INGEST",f.pdf)).status,200);
  const {receipt}=await (await f.call("REVIEW")).json();
  assert.equal((await f.call("CONFIRM_REVIEW",JSON.stringify({receipt,confirmReview:true}))).status,200);
  for(const altered of [{...receipt,proof:"0".repeat(64)},{...receipt,expiresAt:Date.now()-1}]){
    assert.equal((await f.call("READ",JSON.stringify({receipt:altered}))).status,409);
  }
  f.env.CRM_BRANDSPRK_OUTBOUND_APPROVAL=JSON.stringify({...f.binding,id:"synthetic-deck-object-2"});
  assert.equal((await f.call("READ",JSON.stringify({receipt}))).status,409);
});

 test("resume restores only confirmed current owner review without extending validity",async()=>{
  const f=fixture();
  assert.equal((await f.call("INGEST",f.pdf)).status,200);
  const {receipt}=await (await f.call("REVIEW")).json();
  assert.equal((await f.call("RESUME_REVIEW")).status,409);
  assert.equal((await f.call("CONFIRM_REVIEW",JSON.stringify({receipt,confirmReview:true}))).status,200);
  assert.equal((await f.call("RESUME_REVIEW",undefined,{"x-application-owner-token":"invalid"})).status,403);
  assert.equal((await f.call("RESUME_REVIEW",undefined,{origin:"https://example.test"})).status,403);
  const result=await f.call("RESUME_REVIEW");
  assert.equal(result.status,200);
  const resumed=await result.json();
  assert.deepEqual(resumed.receipt,receipt);
  assert.deepEqual(resumed.binding,f.binding);
  assert.equal(resumed.reviewSaved,true);
  assert.equal(resumed.externalAttachmentReady,false);
  assert.equal(f.reviews.size,1);
  assert.equal(await (await f.call("READ",JSON.stringify({receipt:resumed.receipt}))).text(),f.pdf);
  const saved=f.reviews.get(receipt.id);
  f.reviews.set(receipt.id,{...saved,ciphertext:"0".repeat(64)});
  assert.equal((await f.call("RESUME_REVIEW")).status,409);
  f.reviews.set(receipt.id,{...saved,expiresAt:new Date(Date.now()-1)});
  assert.equal((await f.call("RESUME_REVIEW")).status,409);
  f.reviews.set(receipt.id,saved);
  f.env.CRM_BRANDSPRK_OUTBOUND_APPROVAL=JSON.stringify({...f.binding,id:"synthetic-deck-object-2"});
  assert.equal((await f.call("RESUME_REVIEW")).status,409);
});

test("internal packet binds current canonical facts to exact private attachment; changed facts invalidate saved confirmation",async()=>{
  const f=fixture();
  assert.equal((await f.call("INGEST",f.pdf)).status,200);
  const draft=await (await f.call("REVIEW")).json();
  assert.deepEqual(draft.packet.profile,applicationReview.canonicalProfile("BRANDSPRK"));
  assert.deepEqual(draft.packet.attachment,f.binding);
  assert.equal(draft.packet.mode,"internal-only");
  assert.equal(draft.packet.route,null);
  assert.equal(draft.packet.externalAttachmentReady,false);
  assert.equal(draft.packet.submissionAuthorized,false);
  const confirm=JSON.stringify({receipt:draft.receipt,confirmReview:true});
  const saved=await (await f.call("CONFIRM_REVIEW",confirm)).json();
  assert.deepEqual(saved.packet,draft.packet);
  assert.equal(saved.reviewSaved,true);
  const resumed=await (await f.call("RESUME_REVIEW")).json();
  assert.deepEqual(resumed.packet,draft.packet);
  assert.equal((await f.call("READ",JSON.stringify({receipt:resumed.receipt}))).status,200);
  f.profile.targetUsd="1";
  assert.equal((await f.call("CONFIRM_REVIEW",confirm)).status,409);
  assert.equal((await f.call("RESUME_REVIEW")).status,409);
  assert.equal((await f.call("READ",JSON.stringify({receipt:resumed.receipt}))).status,409);
  const current=await (await f.call("REVIEW")).json();
  assert.notEqual(current.receipt.digest,draft.receipt.digest);
  assert.equal((await f.call("READ",JSON.stringify({receipt:current.receipt}))).status,409);
  assert.equal(f.reviews.size,1);
});

test("private deck refuses production-origin spoofing against preview URL or deploy context",async()=>{
 const f=fixture();
 assert.equal((await f.call("INGEST",f.pdf,{},"https://deploy-preview-19--arqonecrm.netlify.app")).status,403);
 f.env.CONTEXT="deploy-preview";assert.equal((await f.call("INGEST",f.pdf)).status,403);
 assert.equal(f.decks.size,0);assert.equal(f.reviews.size,0);
});
