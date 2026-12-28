import { createHmac, timingSafeEqual } from "node:crypto";
import { acceptPlacePulseIntake, parsePlacePulseIntake } from "@/lib/placePulseIntake";

export const runtime = "nodejs";

const maxBodyBytes = 8 * 1024;
const maxSkewSeconds = 300;
const hex64 = /^[a-f0-9]{64}$/;

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function readRawBody(req: Request): Promise<Buffer | null> {
  if (Number(req.headers.get("content-length")) > maxBodyBytes) return null;
  if (!req.body) return Buffer.alloc(0);

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return Buffer.concat(chunks, length);
      length += chunk.value.byteLength;
      if (length > maxBodyBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.PLACEPULSE_CRM_INTAKE_SECRET;
  if (process.env.PLACEPULSE_CRM_INTAKE_ENABLED !== "true" || !secret || !hex64.test(secret)) {
    return json({ error: "Not found" }, 404);
  }

  const timestamp = req.headers.get("x-placepulse-timestamp") ?? "";
  const signature = req.headers.get("x-placepulse-signature") ?? "";
  if (!/^[1-9]\d{0,10}$/.test(timestamp) || !hex64.test(signature) ||
      Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > maxSkewSeconds) {
    return json({ error: "Unauthorized" }, 401);
  }

  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return json({ error: "Expected JSON" }, 415);
  }

  let raw: Buffer | null;
  try {
    raw = await readRawBody(req);
  } catch {
    return json({ error: "Unreadable body" }, 400);
  }
  if (!raw) return json({ error: "Body too large" }, 413);

  const expected = createHmac("sha256", secret).update(`v1\n${timestamp}\n`).update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) {
    return json({ error: "Unauthorized" }, 401);
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const valid = parsePlacePulseIntake(body);
  if (!valid) return json({ error: "Invalid intake payload" }, 400);

  try {
    const result = await acceptPlacePulseIntake(valid);
    if (result.status === "conflict") return json({ error: "Event payload conflict" }, 409);
    return json(result, 202);
  } catch {
    console.error("PlacePulse intake persistence unavailable");
    return json({ error: "Intake temporarily unavailable" }, 503);
  }
}
