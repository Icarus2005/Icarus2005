import { createHash, timingSafeEqual } from "node:crypto";

const BASE = "https://api.onkernel.com";
const TEST_URL = "https://example.com/";
export const PILOT_ORIGIN = "https://arqonecrm.netlify.app";
type Stage = "create" | "navigate" | "cleanup";
type Step = { stage: Stage; ok: boolean; ms: number; status?: number; detail?: string };
export type KernelPilotResult = { ok: boolean; steps: Step[]; totalMs: number; cleanup: "confirmed" | "unconfirmed" | "not-created"; title?: string; checkedAt: string };

export function pilotAuthorized(header: string | null, origin: string | null, password: string | undefined) {
  if (!password || origin !== PILOT_ORIGIN || !header?.startsWith("Basic ")) return false;
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon < 0) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(decoded.slice(colon + 1)), digest(password));
}

class KernelRequestError extends Error {
  constructor(public status?: number) { super("Kernel request failed"); }
}

export async function runKernelPilot(apiKey: string, request: typeof fetch = fetch): Promise<KernelPilotResult> {
  const started = Date.now();
  const steps: Step[] = [];
  let id: string | undefined;
  let title: string | undefined;
  let cleanup: KernelPilotResult["cleanup"] = "not-created";
  async function call(path: string, method: string, timeout: number, body?: unknown) {
    const res = await request(BASE + path, {
      method, redirect: "error", cache: "no-store",
      headers: { Authorization: "Bearer " + apiKey, Accept: "application/json", ...(body ? {"Content-Type":"application/json"} : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw new KernelRequestError(res.status);
    return res;
  }
  async function step(stage: Stage, work: () => Promise<void>) {
    const t = Date.now();
    try { await work(); steps.push({ stage, ok:true, ms:Date.now()-t }); return true; }
    catch (e) {
      steps.push({ stage, ok:false, ms:Date.now()-t, ...(e instanceof KernelRequestError ? {status:e.status} : {}), detail: stage === "cleanup" ? "Check Kernel sessions; the short inactivity timeout is the fallback." : "Request failed or the expected result was not verified." });
      return false;
    }
  }
  try {
    // Creation may be accepted even when the network fails. Never retry it automatically.
    cleanup = "unconfirmed";
    const created = await step("create", async () => {
      const res = await call("/browsers", "POST", 7000, {name:"arqone-crm-pilot",headless:true,stealth:false,gpu:false,timeout_seconds:60});
      const data = await res.json();
      if (typeof data.session_id !== "string" || !/^[a-zA-Z0-9_-]{1,150}$/.test(data.session_id)) throw new Error("Invalid session identifier");
      id = data.session_id;
    });
    if (created && id) await step("navigate", async () => {
      // Fixed code and destination. No caller-provided script, URL, credentials or profile.
      const code = 'const response = await page.goto("https://example.com/", {waitUntil:"domcontentloaded",timeout:8000}); return {title:await page.title(),url:page.url(),status:response?.status()};';
      const res = await call("/browsers/"+encodeURIComponent(id!)+"/playwright/execute", "POST", 12000, {code,timeout_sec:10});
      const data = await res.json();
      if (data.success !== true || data.result?.title !== "Example Domain" || data.result?.url !== TEST_URL || data.result?.status !== 200) throw new Error("Unexpected navigation result");
      title = "Example Domain";
    });
  } finally {
    if (id) {
      const sessionId = id;
      const removed = await step("cleanup", async () => {
        await call("/browsers/"+encodeURIComponent(sessionId), "DELETE", 5000);
      });
      cleanup = removed ? "confirmed" : "unconfirmed";
    }
  }
  return {ok:steps.length===3 && steps.every(s=>s.ok) && cleanup==="confirmed",steps,totalMs:Date.now()-started,cleanup,...(title?{title}:{}),checkedAt:new Date().toISOString()};
}
