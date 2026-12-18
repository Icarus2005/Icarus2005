import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDailyActionBrief, dubaiCalendarDay, type BriefRoute } from "../src/lib/fundraising/dailyActionBrief";

const round = "brandsprk-preseed-2026";
const now = new Date("2026-12-18T01:00:00Z");
const route = (id: string, changes: Partial<BriefRoute> = {}): BriefRoute => ({
  id, roundKey:round, name:id, priority:"Now", status:"NOT_STARTED", sourceStatus:"Not started",
  firstSentAt:null,lastSentAt:null,contact:{email:id+"@example.test"},tasks:[],dispatches:[],
  drafts:[{subject:"Synthetic intro",body:"Synthetic draft",channel:"EMAIL",condition:"Review"}],...changes
});
const actions = (routes: BriefRoute[], cross: string[] = []) => buildDailyActionBrief(routes,round,cross,now);

test("reconciliation and warm conversations precede new outreach; closed routes stay closed",()=>{
  const result=actions([route("draft"),route("replied",{status:"REPLIED"}),route("previous",{status:"SUBMITTED_PREVIOUSLY"}),
    route("uncertain",{status:"REJECTED",dispatches:[{state:"UNCERTAIN"}]}),route("rejected",{status:"REJECTED"}),route("hold",{priority:"Hold"}),route("other",{roundKey:"placepulse-preseed-2026"})]);
  assert.deepEqual(result.map(x=>[x.id,x.kind]),[["uncertain","RECONCILE"],["previous","HISTORY"],["replied","CONVERSATION"],["draft","REVIEW_DRAFT"]]);
  assert.match(result[0].next,/Do not retry/);
});
test("historical status, conflicting timestamps and duplicate recipients cannot appear as initial drafts",()=>{
  const result=actions([route("historical",{sourceStatus:" Submitted previously "}), route("conflict",{lastSentAt:"2026-12-03T09:00:00Z"}),
    route("cross",{contact:{email:" SHARED@example.test "}}),route("same1",{contact:{email:"pair@example.test"}}),
    route("same2",{contact:{email:"PAIR@example.test"}}),route("thread",{drafts:[{subject:"x",body:"x",channel:"EMAIL",condition:"Reply in original acknowledgement thread"}]})],["shared@example.test"]);
  assert.equal(result.length,6);
  assert.ok(result.every(x=>x.kind==="HISTORY"));
});
test("Dubai day, invalid dates, and scheduled followups are handled without premature outreach",()=>{
  assert.equal(dubaiCalendarDay("2026-12-17T20:00:00Z"),"2026-12-18");
  assert.equal(dubaiCalendarDay("bad"),null);
  const contact=(id:string,dueDate:string)=>route(id,{status:"CONTACTED",firstSentAt:"2026-12-01T00:00:00Z",tasks:[{id:`fundraise_${id}_1`,dueDate}]});
  const result=actions([contact("today","2026-12-17T20:00:00Z"),contact("old","2026-12-17T01:00:00Z"),
    contact("future","2026-12-18T20:00:00Z"),contact("invalid","bad")]);
  assert.deepEqual(result.map(x=>[x.id,x.kind]),[["old","FOLLOWUP"],["today","FOLLOWUP"]]);
});
test("missing verified contact or draft is qualification; no state is changed",()=>{
  const input=[route("no-contact",{contact:null}),route("no-draft",{drafts:[]}),route("qualify",{priority:"Qualify"})];
  const before=JSON.stringify(input);
  assert.ok(actions(input).every(x=>x.kind==="QUALIFY"));
  assert.equal(JSON.stringify(input),before);
  assert.deepEqual(buildDailyActionBrief(input,round,[],new Date("invalid")),[]);
});
