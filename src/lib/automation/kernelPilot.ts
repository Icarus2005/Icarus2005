import { createHash, timingSafeEqual } from "node:crypto";

const BASE = "https://api.onkernel.com";
const TEST_URL = "https://example.com/";
export const PILOT_ORIGIN = "https://arqonecrm.netlify.app";
export const APPLICATION_TARGETS = {
  everywhere: {label:"Everywhere Ventures",url:"https://airtable.com/appeY02X0EMCQQ19G/shrjpNqWOj0SJP1ix",hosts:["airtable.com","www.airtable.com"]},
  lvlup: {label:"LvlUp Ventures",url:"https://www.lvlup.vc/apply/funding-application",hosts:["www.lvlup.vc","lvlup.vc","form.jotform.com","airtable.com","form.typeform.com","tally.so"]},
  plusvc: {label:"Plus VC",url:"https://form.jotform.com/202324385599059",hosts:["form.jotform.com"]},
  wamda: {label:"Wamda",url:"https://www.wamda.com/contact/pitch-to-wamda",hosts:["www.wamda.com","wamda.com"]},
} as const;
export type ApplicationTarget = keyof typeof APPLICATION_TARGETS;
export function isApplicationTarget(v:unknown): v is ApplicationTarget {
  return typeof v==="string" && Object.prototype.hasOwnProperty.call(APPLICATION_TARGETS,v);
}
export type FormField = {label:string;kind:string;required:boolean};
export type FormDiscovery = {target:ApplicationTarget;fields:FormField[];verificationDetected:boolean;uninspectedFrames:number;status:number};
type Stage = "create" | "navigate" | "cleanup";
type Step = { stage: Stage; ok: boolean; ms: number; status?: number; detail?: string };
export type KernelPilotResult = { ok: boolean; steps: Step[]; totalMs: number; cleanup: "confirmed" | "unconfirmed" | "not-created"; title?: string; discovery?: FormDiscovery; checkedAt: string };

export function pilotAuthorized(header: string | null, origin: string | null, password: string | undefined) {
  if (!password || origin !== PILOT_ORIGIN || !header?.startsWith("Basic ")) return false;
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon < 0) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(decoded.slice(colon + 1)), digest(password));
}

/** Independent, high-entropy owner credential; never reuse the shared CRM password.
 * Transitional gate for metered browser actions, not a replacement for per-user auth.
 */
export function applicationOwnerAuthorized(header: string | null, token: string | undefined, sharedPassword: string | undefined) {
  if (!token || !sharedPassword || token === sharedPassword || !/^[A-Za-z0-9_-]{32,128}$/.test(token) || !header || !/^[A-Za-z0-9_-]{32,128}$/.test(header)) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(header), digest(token));
}

class KernelRequestError extends Error {
  constructor(public status?: number) { super("Kernel request failed"); }
}

export async function runKernelPilot(apiKey: string, request: typeof fetch = fetch, target?: ApplicationTarget): Promise<KernelPilotResult> {
  const started = Date.now();
  const steps: Step[] = [];
  let id: string | undefined;
  let title: string | undefined;
  let discovery: FormDiscovery | undefined;
  if (target !== undefined && !isApplicationTarget(target)) throw new Error("Unsupported application target");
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
      const config = target ? APPLICATION_TARGETS[target] : undefined;
      const code = config ? `
        const response = await page.goto(${JSON.stringify(config.url)}, {waitUntil:"domcontentloaded",timeout:8000});
        const hosts = ${JSON.stringify(config.hosts)};
        const permitted = (url) => { try { const u=new URL(url); return u.protocol==="https:" && hosts.includes(u.hostname); } catch { return false; } };
        if (!permitted(page.url())) return {blocked:true,status:response?.status()};
        // Bounded DOM-only read. No filling, clicking, credentials, input values or submission.
        await page.waitForTimeout(500);
        const fields=[]; let verificationDetected=false; const frames=page.frames(); let uninspectedFrames=Math.max(0,frames.length-8);
        for (const frame of frames.slice(0,8)) {
          if (!permitted(frame.url())) {uninspectedFrames++;continue;}
          const view=await frame.evaluate(()=>{
            const clean=(s)=>String(s||"").replace(/\\s+/g," ").trim().slice(0,160);
            const visible=(el)=>!!(el.getClientRects().length && getComputedStyle(el).visibility!=="hidden");
            const entries=Array.from(document.querySelectorAll("input,select,textarea")).filter(el=>visible(el) && !["hidden","submit","reset","button","image","password"].includes(el.type)).slice(0,80).map(el=>({
              label:clean(Array.from(el.labels||[]).map(l=>l.innerText).join(" ")||el.getAttribute("aria-label")||el.getAttribute("placeholder")||el.getAttribute("name")),
              kind:clean(el.tagName==="INPUT"?el.type:el.tagName.toLowerCase()),
              required:!!el.required||el.getAttribute("aria-required")==="true"
            })).filter(f=>f.label);
            return {fields:entries,verificationDetected:!!document.querySelector('iframe[src*="captcha"],[class*="captcha"],[id*="captcha"],input[type="password"]')};
          });
          fields.push(...view.fields);verificationDetected ||= view.verificationDetected;
        }
        return {fields:fields.slice(0,80),verificationDetected,uninspectedFrames,status:response?.status(),host:new URL(page.url()).hostname};
      ` : 'const response = await page.goto("https://example.com/", {waitUntil:"domcontentloaded",timeout:8000}); return {title:await page.title(),url:page.url(),status:response?.status()};';
      const res = await call("/browsers/"+encodeURIComponent(id!)+"/playwright/execute", "POST", 12000, {code,timeout_sec:10});
      const data = await res.json();
      if (data.success !== true) throw new Error("Unexpected navigation result");
      if (target && config) {
        const view=data.result;
        if (!view || !config.hosts.some(host=>host===view.host) || view.status!==200 || typeof view.verificationDetected!=="boolean" || !Number.isSafeInteger(view.uninspectedFrames) || view.uninspectedFrames<0 || !Array.isArray(view.fields) || view.fields.length>80) throw new Error("Application discovery not verified");
        const fields:FormField[]=view.fields.flatMap((f:unknown)=>{
          if (!f || typeof f!=="object") return [];
          const row=f as Record<string,unknown>;
          if(typeof row.label!=="string"||!row.label.trim()||typeof row.kind!=="string"||row.kind==="password"||row.kind==="hidden")return [];
          return [{label:row.label.slice(0,160),kind:row.kind.slice(0,30),required:row.required===true}];
        });
        discovery={target,fields,verificationDetected:view.verificationDetected===true,uninspectedFrames:view.uninspectedFrames,status:200};
        if (!fields.length) throw new Error("No form fields verified");
      } else {
        if (data.result?.title !== "Example Domain" || data.result?.url !== TEST_URL || data.result?.status !== 200) throw new Error("Unexpected navigation result");
        title = "Example Domain";
      }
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
  return {ok:steps.length===3 && steps.every(s=>s.ok) && cleanup==="confirmed",steps,totalMs:Date.now()-started,cleanup,...(title?{title}:{}),...(discovery?{discovery}:{}),checkedAt:new Date().toISOString()};
}
