import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { pilotAuthorized, applicationOwnerAuthorized, runKernelPilot, isApplicationTarget, type ApplicationTarget } from "@/lib/automation/kernelPilot";

import { startFixture, finishFixture, planPlacePulse } from "@/lib/automation/applicationFixture";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const json = (value: unknown, status=200) => NextResponse.json(value,{status,headers:{"Cache-Control":"no-store"}});

export async function POST(req: NextRequest) {
  // Fail closed even if the existing CRM middleware is disabled or bypassed.
  if (!pilotAuthorized(req.headers.get("authorization"), req.headers.get("origin"), process.env.CRM_ACCESS_PASSWORD))
    return json({error:"Authorized production CRM session required."},403);
  if (req.headers.get("sec-fetch-site") && req.headers.get("sec-fetch-site") !== "same-origin")
    return json({error:"Same-origin request required."},403);
  // A shared CRM login alone must never authorize a metered browser action.
  if (!applicationOwnerAuthorized(req.headers.get("x-application-owner-token"), process.env.CRM_APPLICATION_OWNER_TOKEN, process.env.CRM_ACCESS_PASSWORD))
    return json({error:"Separate Application Agent owner authorization required."},403);
  const key = process.env.KERNEL_API_KEY?.trim();
  if (!key) return json({error:"KERNEL_API_KEY is not available in the function runtime."},503);
  try {
    const input = await req.text();
    let target: ApplicationTarget | undefined;
    if(input.length>800) return json({error:"Invalid pilot request."},400);
    let payload: Record<string,unknown>;
    try {payload=JSON.parse(input);} catch {return json({error:"Invalid pilot request."},400);}
    if(!payload || typeof payload!=="object" || Array.isArray(payload) || payload.approved!==true) return json({error:"Explicit approval is required for each browser action."},400);
    delete payload.approved;
    if (payload.action==="START_FIXTURE" || payload.action==="REVIEW_FIXTURE" || payload.action==="CLOSE_FIXTURE") {
      const start=payload.action==="START_FIXTURE";
      if(Object.keys(payload).length!==(start?1:2)||(!start&&typeof payload.token!=="string"))return json({error:"Invalid fixture request."},400);
      const secret=key+"\0"+process.env.CRM_ACCESS_PASSWORD;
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
    return json({...result,...(result.ok&&result.discovery?.target==="everywhere"?{answerReview:planPlacePulse(result.discovery,undefined)}:{})},result.ok?200:502);
  } catch {
    return json({error:"Pilot could not complete. Do not retry until you have checked the Kernel sessions dashboard."},503);
  }
}
