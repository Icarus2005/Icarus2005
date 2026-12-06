import {test} from "node:test";
import assert from "node:assert/strict";
import {pilotAuthorized,applicationOwnerAuthorized,runKernelPilot,PILOT_ORIGIN,isApplicationTarget,type ApplicationTarget} from "../src/lib/automation/kernelPilot";

test("Kernel pilot refuses missing credentials and cross-origin calls",()=>{
  const header="Basic "+Buffer.from("owner:test-only").toString("base64");
  assert.equal(pilotAuthorized(header,PILOT_ORIGIN,"test-only"),true);
  assert.equal(pilotAuthorized(header,PILOT_ORIGIN,undefined),false);
  assert.equal(pilotAuthorized(header,"https://other.example","test-only"),false);
  assert.equal(pilotAuthorized(null,PILOT_ORIGIN,"test-only"),false);
  assert.equal(pilotAuthorized(header,PILOT_ORIGIN,"wrong"),false);
});
test("Application Agent requires a separate configured owner credential",()=>{
  const token="synthetic_owner_credential_0123456789";
  assert.equal(applicationOwnerAuthorized(token,token,"shared-test-password"),true);
  assert.equal(applicationOwnerAuthorized(null,token,"shared-test-password"),false);
  assert.equal(applicationOwnerAuthorized("shared-test-password",token,"shared-test-password"),false);
  assert.equal(applicationOwnerAuthorized(token,undefined,"shared-test-password"),false);
  assert.equal(applicationOwnerAuthorized(token,token,undefined),false);
  assert.equal(applicationOwnerAuthorized(token,token,token),false);
  assert.equal(applicationOwnerAuthorized("short","short","shared-test-password"),false);
  assert.equal(applicationOwnerAuthorized(token+"!",token,"shared-test-password"),false);
});
function fake(responses:Response[]){
  const calls:{url:string;method:string;body:unknown;auth:string|null}[]=[];
  const request:typeof fetch=async (url,init)=>{
    calls.push({url:String(url),method:init?.method??"GET",body:init?.body?JSON.parse(String(init.body)):null,auth:new Headers(init?.headers).get("authorization")});
    const response=responses.shift();
    if(!response)throw new Error("Unexpected request");
    return response;
  };
  return {calls,request};
}
const create=()=>Response.json({session_id:"pilot_test",cdp_ws_url:"wss://secret.example/?jwt=PRIVATE"});
const navigate=()=>Response.json({success:true,result:{title:"Example Domain",url:"https://example.com/",status:200},stdout:"PRIVATE"});
const deleted=()=>new Response(null,{status:204});
test("Kernel pilot verifies exact page and closes only its own session, without returning secrets",async()=>{
  const f=fake([create(),navigate(),deleted()]);
  const r=await runKernelPilot("test-key",f.request);
  assert.equal(r.ok,true);assert.equal(r.cleanup,"confirmed");
  assert.deepEqual(f.calls.map(c=>c.method),["POST","POST","DELETE"]);
  assert.equal(f.calls[2].url,"https://api.onkernel.com/browsers/pilot_test");
  assert.deepEqual(f.calls[0].body,{name:"arqone-crm-pilot",headless:true,stealth:false,gpu:false,timeout_seconds:60});
  assert.ok(f.calls.every(c=>c.auth==="Bearer test-key"));
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE|test-key|pilot_test|cdp_ws_url/);
});
test("Kernel pilot cleans up after failed navigation and never reports false success",async()=>{
  const f=fake([create(),Response.json({success:false,error:"PRIVATE"}),deleted()]);
  const r=await runKernelPilot("test-key",f.request);
  assert.equal(r.ok,false);assert.equal(r.cleanup,"confirmed");assert.equal(f.calls.length,3);
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE/);
});
test("Kernel pilot does not retry ambiguous creation and reports unconfirmed cleanup",async()=>{
  const f=fake([new Response("PRIVATE",{status:529})]);
  const r=await runKernelPilot("test-key",f.request);
  assert.equal(r.ok,false);assert.equal(r.cleanup,"unconfirmed");assert.equal(f.calls.length,1);assert.equal(r.steps[0].status,529);
});
test("Kernel pilot reports cleanup failure rather than claiming complete",async()=>{
  const f=fake([create(),navigate(),new Response("PRIVATE",{status:403})]);
  const r=await runKernelPilot("test-key",f.request);
  assert.equal(r.ok,false);assert.equal(r.cleanup,"unconfirmed");assert.equal(r.steps[2].status,403);
});

test("Kernel discovery only permits catalog targets",async()=>{
  assert.equal(isApplicationTarget("lvlup"),true);
  assert.equal(isApplicationTarget("toString"),false);
  assert.equal(isApplicationTarget("https://external.example"),false);
  const f=fake([]);
  await assert.rejects(runKernelPilot("test-key",f.request,"https://external.example" as ApplicationTarget),/Unsupported/);
  assert.equal(f.calls.length,0);
});
test("Kernel discovery returns only field metadata, flags verification and deletes the session",async()=>{
  const f=fake([create(),Response.json({success:true,result:{status:200,host:"airtable.com",verificationDetected:true,uninspectedFrames:1,fields:[{label:"Company name",kind:"text",required:true,value:"PRIVATE"},{label:"Password",kind:"password",required:true,value:"PRIVATE"}]},stdout:"PRIVATE"}),deleted()]);
  const r=await runKernelPilot("test-key",f.request,"everywhere");
  assert.equal(r.ok,true);
  assert.deepEqual(r.discovery,{target:"everywhere",fields:[{label:"Company name",kind:"text",required:true}],verificationDetected:true,uninspectedFrames:1,status:200});
  assert.equal(r.cleanup,"confirmed");
  assert.match(JSON.stringify(f.calls[1].body),/airtable.com/);
  assert.doesNotMatch(JSON.stringify(r),/PRIVATE/);
});
test("Kernel discovery rejects unexpected host and empty fields; cleanup remains mandatory",async()=>{
  for(const view of [{status:200,host:"wrong.example",fields:[{label:"Company",kind:"text"}]},{status:200,host:"airtable.com",fields:[]}]){
    const f=fake([create(),Response.json({success:true,result:view}),deleted()]);
    const r=await runKernelPilot("test-key",f.request,"everywhere");
    assert.equal(r.ok,false);assert.equal(r.cleanup,"confirmed");
    assert.equal(f.calls.length,3);
  }
});

test("Kernel discovery refuses missing or invalid verification and frame metadata",async()=>{
  const fields=[{label:"Company",kind:"text",required:true}];
  for (const extra of [{uninspectedFrames:0},{verificationDetected:false},{verificationDetected:false,uninspectedFrames:-1},{verificationDetected:false,uninspectedFrames:0.5}]){
    const f=fake([create(),Response.json({success:true,result:{status:200,host:"airtable.com",fields,...extra}}),deleted()]);
    const r=await runKernelPilot("test-key",f.request,"everywhere");
    assert.equal(r.ok,false);
    assert.equal(r.cleanup,"confirmed");
  }
});
