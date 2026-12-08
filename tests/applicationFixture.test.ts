import {test} from "node:test";
import assert from "node:assert/strict";
import {startFixture,finishFixture,sealFixtureTicket,openFixtureTicket,planPlacePulse,sealDiscoveryReview,openDiscoveryReview} from "../src/lib/automation/applicationFixture";
import type {FormDiscovery} from "../src/lib/automation/kernelPilot";
const secret="fixture-test-secret";
const read=()=>Response.json({success:true,result:{venture:"Example Venture",website:"https://example.com/",revenue:"",deckEmpty:true},stdout:"PRIVATE"});
function fake(responses:Response[]){
 const calls:{url:string;method:string;body:any}[]=[];
 const request:typeof fetch=async(url,init)=>{calls.push({url:String(url),method:init?.method||"GET",body:init?.body?JSON.parse(String(init.body)):null});const r=responses.shift();if(!r)throw Error("unexpected");return r;};
 return {calls,request};
}
test("two calls retain then verify and close the same synthetic session; no raw provider id",async()=>{
 const f=fake([Response.json({session_id:"private_session",cdp_ws_url:"PRIVATE"}),read(),read(),new Response(null,{status:204})]);
 const a=await startFixture("test",secret,f.request);
 assert.equal(a.ok,true);assert.equal(a.cleanup,"retained");
 assert.ok("token" in a&&a.token);
 assert.doesNotMatch(JSON.stringify(a),/private_session|PRIVATE|cdp_ws_url/);
 const b=await finishFixture("test",secret,a.token,true,f.request);
 assert.equal(b.ok,true);assert.equal(b.verified,true);assert.equal(b.cleanup,"confirmed");
 assert.deepEqual(f.calls.map(c=>c.method),["POST","POST","POST","DELETE"]);
 assert.equal(f.calls[1].url,f.calls[2].url);
 assert.equal(f.calls[0].body.timeout_seconds,120);
 assert.deepEqual(f.calls[0].body.network.allowed_hosts,["example.com"]);
 assert.doesNotMatch(f.calls[1].body.code,/\.submit\(|\.click\(/);
});
test("ticket tampering, wrong secret and expiry fail closed",()=>{
 const now=Date.now();const token=sealFixtureTicket({id:"private_session",expiresAt:now+1000},secret);
 assert.equal(openFixtureTicket(token,secret,now)?.id,"private_session");
 assert.equal(openFixtureTicket(token,"wrong",now),null);
 const changed=(token[0]==="A"?"B":"A")+token.slice(1);
 assert.equal(openFixtureTicket(changed,secret,now),null);
 assert.equal(openFixtureTicket(token,secret,now+1001),null);
 assert.ok(openFixtureTicket(token,secret,now+1001,true));
});
test("failed readback cleans up, no automatic retry; failed cleanup never reports success",async()=>{
 const f=fake([Response.json({session_id:"s"}),Response.json({success:false,error:"PRIVATE"}),new Response(null,{status:204})]);
 const a=await startFixture("test",secret,f.request);
 assert.equal(a.ok,false);assert.equal(a.cleanup,"confirmed");assert.doesNotMatch(JSON.stringify(a),/PRIVATE/);
 const t=sealFixtureTicket({id:"s",expiresAt:Date.now()+10000},secret);
 const g=fake([read(),new Response("PRIVATE",{status:403})]);
 const b=await finishFixture("test",secret,t,true,g.request);
 assert.equal(b.ok,false);assert.equal(b.cleanup,"unconfirmed");
});
const d:FormDiscovery={target:"everywhere",status:200,verificationDetected:false,uninspectedFrames:0,fields:[
 {label:"Website",kind:"url",required:true},{label:"MRR",kind:"number",required:true},{label:"Consent",kind:"text",required:true},{label:"Deck",kind:"file",required:true}
]};
const now=Date.parse("2026-12-02T00:00:00Z");
const entry={label:"Website",kind:"url",value:"https://example.com/",source:"Owner-reviewed fixture",verifiedAt:"2026-12-01T00:00:00Z"};
const profile=(entries:any[],venture="PLACEPULSE")=>JSON.stringify({venture,target:"everywhere",entries});
test("review mapping is exact, venture-isolated, dated and blocks missing financials and consent",()=>{
 assert.deepEqual(planPlacePulse(d,profile([entry]),now).map(x=>x.status),["proposed","missing","manual","manual"]);
 assert.equal(planPlacePulse(d,profile([entry],"BRANDSPRK"),now)[0].status,"missing");
 assert.equal(planPlacePulse(d,profile([entry,entry]),now)[0].status,"missing");
 assert.equal(planPlacePulse(d,profile([{...entry,verifiedAt:"2026-10-01"}]),now)[0].status,"missing");
 assert.equal(planPlacePulse(d,profile([{...entry,value:"javascript:alert(1)"}]),now)[0].status,"missing");
 assert.equal(planPlacePulse({...d,verificationDetected:true},profile([entry]),now)[0].status,"manual");
 assert.equal(planPlacePulse({...d,fields:[...d.fields,d.fields[0]]},profile([entry]),now)[0].status,"manual");
 assert.deepEqual(planPlacePulse({...d,target:"lvlup"},profile([entry]),now),[]);
});


test("discovery review receipts bind exact field metadata to the owner and expire after 15 minutes",()=>{
 const receipt=sealDiscoveryReview(d,secret,now);
 assert.deepEqual(openDiscoveryReview(receipt,secret,now),d);
 assert.equal(openDiscoveryReview(receipt,"different-owner",now),null);
 assert.equal(openDiscoveryReview(receipt,secret,now-1),null);
 assert.equal(openDiscoveryReview(receipt,secret,now+15*60_000),null);
 const [payload,sig]=receipt.split(".");
 const modified=Buffer.from(JSON.stringify({discovery:{...d,verificationDetected:true},issuedAt:now}),"utf8").toString("base64url");
 assert.notEqual(modified,payload);
 assert.equal(openDiscoveryReview(modified+"."+sig,secret,now),null);
 assert.equal(openDiscoveryReview(receipt+"!",secret,now),null);
 assert.throws(()=>sealDiscoveryReview({...d,target:"lvlup"},secret,now),/Unsupported/);
 assert.equal(openDiscoveryReview(sealDiscoveryReview({...d,fields:[]},secret,now),secret,now),null);
});
test("signed discovery does not turn review proposals into a permission to transmit values",()=>{
 const guarded={...d,uninspectedFrames:1};
 const receipt=sealDiscoveryReview(guarded,secret,now);
 const discovered=openDiscoveryReview(receipt,secret,now);
 assert.ok(discovered);
 assert.deepEqual(planPlacePulse(discovered,profile([entry]),now).map(x=>x.status),["manual","manual","manual","manual"]);
 assert.doesNotMatch(receipt,/PRIVATE|example\.com/);
});
