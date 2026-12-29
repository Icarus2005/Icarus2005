import {test} from "node:test";
import assert from "node:assert/strict";
import {canonicalProfile,canonicalReview,reviewDigest,encryptReview,decryptCurrentReview,reviewId,syntheticReviewDiscovery,isSyntheticReviewDiscovery} from "../src/lib/automation/applicationReview";
import type {FormDiscovery} from "../src/lib/automation/kernelPilot";
const d:FormDiscovery={target:"everywhere",status:200,verificationDetected:false,uninspectedFrames:0,fields:[
 {label:"Startup name",kind:"text",required:true},{label:"Website",kind:"url",required:true},
 {label:"Fundraising target (USD)",kind:"number",required:true},{label:"Company legal name",kind:"text",required:true},
 {label:"MRR",kind:"number",required:true},{label:"Consent",kind:"text",required:true},{label:"Deck",kind:"file",required:true}
]};
test("canonical profiles preserve independent current round targets and sites",()=>{
 assert.equal(canonicalProfile("BRANDSPRK").targetUsd,"750000");
 assert.equal(canonicalProfile("PLACEPULSE").targetUsd,"1500000");
 assert.match(canonicalProfile("BRANDSPRK").website,/brandsprk\.io/);
 assert.match(canonicalProfile("PLACEPULSE").website,/placepulse\.io/);
});
test("only explicit aliases with matching types are proposed; other answers remain manual",()=>{
 const s=canonicalReview(d);assert.ok(s);
 assert.deepEqual(s.rows.map(r=>r.status),["proposed","proposed","proposed","manual","manual","manual","manual"]);
 assert.equal(s.rows[2].value,"1500000");
 assert.equal(canonicalReview({...d,target:"lvlup"}),null);
 assert.equal(canonicalReview({...d,verificationDetected:true}),null);
 assert.equal(canonicalReview({...d,uninspectedFrames:1}),null);
 assert.equal(canonicalReview({...d,fields:[{label:"Amount raising",kind:"number",required:true}]}),null);
 assert.equal(canonicalReview({...d,fields:[{label:"Website",kind:"text",required:true}]}),null);
 assert.equal(canonicalReview({...d,fields:[d.fields[0],d.fields[0]]}),null);
});
test("owner review encryption binds exact snapshot, record ID, key and current digest",()=>{
 const s=canonicalReview(d);assert.ok(s);
 const digest=reviewDigest(s),id=reviewId("receipt",digest),secret="synthetic-test-only";
 const encrypted=encryptReview(s,secret,id);
 assert.doesNotMatch(encrypted,/PlacePulse|1500000/);
 assert.deepEqual(decryptCurrentReview(encrypted,secret,id,digest),s);
 assert.equal(decryptCurrentReview(encrypted,"other",id,digest),null);
 assert.equal(decryptCurrentReview(encrypted,secret,"other",digest),null);
 assert.equal(decryptCurrentReview(encrypted,secret,id,"wrong"),null);
 assert.equal(decryptCurrentReview(encryptReview({...s,rows:s.rows.map(r=>({...r,value:"fabricated"}))},secret,id),secret,id,digest),null);
 assert.equal(reviewId("receipt",digest),id);
 assert.notEqual(reviewId("different",digest),id);
});

test("only the fixed synthetic review fixture qualifies",()=>{const f=syntheticReviewDiscovery();assert.equal(isSyntheticReviewDiscovery(f),true);assert.equal(isSyntheticReviewDiscovery(d),false);assert.equal(isSyntheticReviewDiscovery({...f,verificationDetected:true}),false);assert.equal(isSyntheticReviewDiscovery({...f,fields:[...f.fields,{label:"Other",kind:"text",required:true}]}),false);const s=canonicalReview(f);assert.ok(s);assert.deepEqual(s.rows.map(r=>r.status),["proposed","proposed","proposed","manual","manual","manual"]);});
