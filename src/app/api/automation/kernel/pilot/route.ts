import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { pilotAuthorized, runKernelPilot } from "@/lib/automation/kernelPilot";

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
  const key = process.env.KERNEL_API_KEY?.trim();
  if (!key) return json({error:"KERNEL_API_KEY is not available in the function runtime."},503);
  try {
    const input = await req.text();
    if (input !== '{"action":"RUN_PILOT"}') return json({error:"Only the fixed lifecycle pilot is supported."},400);
    const result = await prisma.$transaction(async tx=>{
      const [lock] = await tx.$queryRaw<{acquired:boolean}[]>`SELECT pg_try_advisory_xact_lock(931024772::bigint) AS acquired`;
      if (!lock?.acquired) return null;
      return runKernelPilot(key);
    },{timeout:28000,maxWait:1000});
    if (!result) return json({error:"A pilot is already running. Review its result before another test."},409);
    return json(result,result.ok?200:502);
  } catch {
    return json({error:"Pilot could not complete. Do not retry until you have checked the Kernel sessions dashboard."},503);
  }
}
