import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import * as kernelPilot from "../src/lib/automation/kernelPilot";
import * as privateDeck from "../src/lib/automation/privateDeck";
import * as applicationFixture from "../src/lib/automation/applicationFixture";
import * as applicationReview from "../src/lib/automation/applicationReview";

// Actual route, with no live credentials, database or provider access.
function fixture(){
  const shared="synthetic-shared-password",owner="synthetic_owner_credential_0123456789";
  const env={CONTEXT:"production",CRM_ACCESS_PASSWORD:shared,CRM_APPLICATION_OWNER_TOKEN:owner,KERNEL_API_KEY:"synthetic-key"};
  let externalCalls=0;
  const forbidden=()=>{externalCalls++;throw new Error("Unexpected external or database action");};
  class NextResponse extends Response{
    static json(data:unknown,init?:ResponseInit){return new NextResponse(JSON.stringify(data),init);}
  }
  const source=readFileSync("src/app/api/automation/kernel/pilot/route.ts","utf8");
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const modules:Record<string,unknown>={
    "next/server":{NextResponse},"@/lib/prisma":{prisma:{$transaction:forbidden}},
    "@/lib/automation/kernelPilot":{...kernelPilot,runKernelPilot:forbidden},
    "@/lib/automation/privateDeck":privateDeck,
    "@/lib/automation/applicationFixture":{...applicationFixture,startFixture:forbidden,finishFixture:forbidden},
    "@/lib/automation/applicationReview":applicationReview
  };
  const exports:Record<string,any>={};
  new Function("require","exports","process",compiled)((name:string)=>{if(!(name in modules))throw Error("Unexpected dependency: "+name);return modules[name];},exports,{env});
  const headers={authorization:"Basic "+Buffer.from("crm:"+shared).toString("base64"),origin:kernelPilot.PILOT_ORIGIN,"sec-fetch-site":"same-origin","x-application-owner-token":owner,"content-type":"application/json"};
  const call=(body:BodyInit,override:Record<string,string>={},requestOrigin=kernelPilot.PILOT_ORIGIN)=>exports.POST(new Request(requestOrigin+"/api/automation/kernel/pilot",{method:"POST",headers:{...headers,...override},body}));
  return {call,env,calls:()=>externalCalls};
}
test("owner-only application route rejects oversized bytes, invalid encoding and non-JSON before provider access",async()=>{
  const f=fixture();
  assert.equal((await f.call(JSON.stringify({approved:true,action:"PREPARE_SYNTHETIC_REVIEW"}),{"x-application-owner-token":"bad"})).status,403);
  assert.equal((await f.call(JSON.stringify({approved:true,action:"PREPARE_SYNTHETIC_REVIEW"}),{origin:"https://other.example"})).status,403);
  assert.equal((await f.call(JSON.stringify({approved:true,action:"PREPARE_SYNTHETIC_REVIEW"}),{"content-type":"text/plain"})).status,415);
  assert.equal((await f.call("x".repeat(80001))).status,413);
  assert.equal((await f.call(JSON.stringify({x:"é".repeat(40001)}))).status,413);
  assert.equal((await f.call(new Uint8Array([0xff,0xfe]))).status,400);
  assert.equal(f.calls(),0);
});
test("Everywhere route stays synthetic; unsupported upload or submission cannot invoke provider",async()=>{
  const f=fixture();
  const call=(payload:unknown)=>f.call(JSON.stringify(payload));
  for(const venture of [undefined,"BRANDSPRK","PLACEPULSE"]){
    assert.equal((await call({approved:true,action:"DISCOVER_FORM",target:"everywhere",venture})).status,409);
  }
  assert.equal((await call({approved:true,action:"SUBMIT",target:"everywhere"})).status,400);
  assert.equal((await call({approved:true,action:"UPLOAD_DECK",target:"everywhere"})).status,400);
  assert.equal((await call({approved:false,action:"PREPARE_SYNTHETIC_REVIEW"})).status,400);
  const r=await call({approved:true,action:"PREPARE_SYNTHETIC_REVIEW"});
  assert.equal(r.status,200);
  const value=await r.json();
  assert.equal(value.reviewOnly,true);
  assert.equal(value.cleanup,"not-created");
  assert.equal(value.discovery.target,"everywhere");
  assert.equal(f.calls(),0);
});

test("owner runtime check is zero-cost and rejects spoofed production origin on a preview",async()=>{
 const f=fixture(),body=JSON.stringify({approved:true,action:"CHECK_OWNER_AUTH"});
 const result=await f.call(body);assert.equal(result.status,200);assert.deepEqual(await result.json(),{authorized:true,productionOnly:true,providerCalled:false,databaseCalled:false});
 assert.equal((await f.call(body,{"x-application-owner-token":"invalid"})).status,403);
 assert.equal((await f.call(body,{},"https://deploy-preview-19--arqonecrm.netlify.app")).status,403);
 f.env.CONTEXT="deploy-preview";assert.equal((await f.call(body)).status,403);
 assert.equal(f.calls(),0);
});
