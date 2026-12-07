import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import * as crypto from "node:crypto";
import ts from "typescript";
import * as privateDeck from "../src/lib/automation/privateDeck";
import * as kernelPilot from "../src/lib/automation/kernelPilot";

// Exercise the actual route with in-memory Prisma and Web API doubles. No production
// credentials, database, investor bytes, browser or network are involved.
function fixture(){
  const pdf="%PDF-synthetic review document";
  const bytes=Buffer.from(pdf);
  const binding={id:"synthetic-deck-object-1",version:"BrandSprk-V07-outbound",sha256:crypto.createHash("sha256").update(bytes).digest("hex"),bytes:bytes.length};
  const owner="synthetic_owner_token_only_0123456789",shared="synthetic-shared-password";
  const env={CRM_APPLICATION_OWNER_TOKEN:owner,CRM_ACCESS_PASSWORD:shared,CRM_BRANDSPRK_OUTBOUND_APPROVAL:JSON.stringify(binding)};
  const decks=new Map<string,any>(),reviews=new Map<string,any>();
  const model=(records:Map<string,any>)=>({
    findUnique:async({where}:{where:{id:string}})=>records.get(where.id)??null,
    upsert:async({where,create}:{where:{id:string};create:any})=>{if(!records.has(where.id))records.set(where.id,create);return records.get(where.id);}
  });
  const prisma={privateInvestorDeck:model(decks),applicationReview:model(reviews)};
  class NextResponse extends Response {
    static json(data:unknown,init?:ResponseInit){return new NextResponse(JSON.stringify(data),init);}
  }
  const source=readFileSync("src/app/api/automation/private-deck/route.ts","utf8");
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const modules:Record<string,unknown>={"next/server":{NextResponse},"node:crypto":crypto,"@/lib/prisma":{prisma},"@/lib/automation/kernelPilot":kernelPilot,"@/lib/automation/privateDeck":privateDeck};
  const exports:Record<string,any>={};
  new Function("require","exports","process",compiled)((name:string)=>{if(!(name in modules))throw Error("Unexpected dependency: "+name);return modules[name];},exports,{env});
  async function call(action:string,body?:string,override:Record<string,string>={}){
    return exports.POST(new Request(kernelPilot.PILOT_ORIGIN+"/api/automation/private-deck",{method:"POST",headers:{
      authorization:"Basic "+Buffer.from("crm:"+shared).toString("base64"),origin:kernelPilot.PILOT_ORIGIN,
      "sec-fetch-site":"same-origin","x-application-owner-token":owner,"x-crm-document-action":action,
      "content-type":action==="INGEST"?"application/pdf":"application/json",...override},body}));
  }
  return {pdf,binding,env,decks,reviews,call};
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
