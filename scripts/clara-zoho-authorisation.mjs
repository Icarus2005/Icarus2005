import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const host = "127.0.0.1:59572";
const origin = "http://" + host;
const dataCenter = process.argv[2] ?? "com";
const organizer = "piero@arqonelabs.com";
const scope = [
  "ZohoCalendar.calendar.READ", "ZohoCalendar.freebusy.READ", "ZohoCalendar.event.READ",
  "ZohoCalendar.event.CREATE", "ZohoCalendar.event.UPDATE", "ZohoCalendar.event.DELETE",
].join(",");
const browserKey = randomBytes(32).toString("hex");
const syntax = /^[A-Za-z0-9._-]{12,300}$/;
const calendarUid = /^[A-Za-z0-9_=-]{12,128}$/;
const limit = 2048;
let client;
let saved = false;
let exchanging = false;

if (!["com", "eu", "in", "com.au", "jp", "ca", "sa", "ae"].includes(dataCenter)) {
  throw new Error("Unsupported Zoho data center");
}

function display(response, status, message = "", form = true) {
  const fields = !form ? "" : client
    ? '<label>Fresh one-time Zoho code <input type="password" name="code" maxlength="300" required autofocus></label><button>Authorise Calendar</button>'
    : '<label>Existing client ID <input type="password" name="id" maxlength="300" required autofocus></label><label>Existing client secret <input type="password" name="secret" maxlength="300" required></label><button>Keep client for this session</button>';
  response.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; style-src 'unsafe-inline'",
    "Set-Cookie": "clara-zoho-local=" + browserKey + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=900",
  });
  response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Clara private Zoho authorisation</title>
<style>body{font:17px system-ui,sans-serif;max-width:44rem;margin:9vh auto;padding:0 1.5rem;color:#10213b}
label{display:grid;gap:.35rem;margin:1rem 0}input,button{padding:.65rem;font:inherit}
button{cursor:pointer}code{overflow-wrap:anywhere;user-select:all;display:block;padding:1rem;background:#eff5fa}</style>
<h1>Clara private Zoho authorisation</h1><p>ArqOne Calendar for ${organizer}. This page only accepts connections from this computer.</p>
${message ? '<p role="status">' + message + '</p>' : ""}
${fields ? '<form method="post" autocomplete="off" action="' + (client ? '/authorize' : '/client') + '"><input type="hidden" name="state" value="' + browserKey + '">' + fields + '</form>' : ""}
${client && form ? '<details><summary>Zoho Calendar scopes</summary><code>' + scope + '</code></details>' : ""}</html>`);
}

async function providerJson(url, options) {
  const result = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(12000) });
  if (!result.ok) throw new Error("Provider call failed");
  const body = await result.json();
  if (!body || typeof body !== "object" || body.error) throw new Error("Provider grant rejected");
  return body;
}

function saveGrant(input) {
  return new Promise((resolve, reject) => {
    const saver = fileURLToPath(new URL("./save-clara-zoho-calendar.ps1", import.meta.url));
    const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", saver], {
      windowsHide: true,
      stdio: ["pipe", "ignore", "ignore"],
    });
    proc.on("error", reject);
    proc.stdin.on("error", reject);
    proc.on("exit", status => status === 0 ? resolve() : reject(new Error("Secure grant storage failed")));
    proc.stdin.end(JSON.stringify(input));
  });
}

async function exchange(credentials, code) {
  const grant = await providerJson(`https://accounts.zoho.${dataCenter}/oauth/v2/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: credentials.id, client_secret: credentials.secret, code,
    }),
  });
  if (!syntax.test(grant.access_token ?? "") || !syntax.test(grant.refresh_token ?? "")) {
    throw new Error("No renewable grant");
  }

  try {
    const response = await providerJson(`https://calendar.zoho.${dataCenter}/api/v2/calendars?category=own`, {
      headers: { Authorization: "Zoho-oauthtoken " + grant.access_token, Accept: "application/json" },
    });
    const owned = Array.isArray(response.calendars)
      ? response.calendars.filter(calendar => calendar?.privilege === "owner" && calendar.status === true && calendarUid.test(calendar.uid)) : [];
    const defaults = owned.filter(calendar => calendar.isdefault === true);
    const isolated = owned.filter(calendar => calendar.isdefault === false && calendar.name === "Clara P2 QA");
    if (defaults.length !== 1 || isolated.length !== 1 || defaults[0].uid === isolated[0].uid) {
      throw new Error("Expected owned calendars were not verified");
    }
    await saveGrant({
      dataCenter, clientId: credentials.id, clientSecret: credentials.secret, refreshToken: grant.refresh_token, scope,
      productionCalendarUid: defaults[0].uid, qaCalendarUid: isolated[0].uid,
    });
  } catch (error) {
    // Revoke only the unused refresh token from this exchange, never the existing Mail grant.
    const headers = { Authorization: "Basic " + Buffer.from(credentials.id + ":" + credentials.secret).toString("base64") };
    const body = new URLSearchParams({ token: grant.refresh_token, token_type: "refresh_token" });
    const revoked = await fetch(`https://accounts.zoho.${dataCenter}/oauth/v2/revoke/token`, {
      method: "POST", headers, body, redirect: "error", signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (!revoked?.ok) {
      console.error("Zoho did not confirm revocation of an unused Calendar grant. Stop and review the grant before retrying.");
      throw new Error("Unverified orphan revocation");
    }
    throw error;
  }
}

const server = createServer(async (request, response) => {
  if (request.headers.host !== host || request.socket.remoteAddress !== "127.0.0.1") {
    response.writeHead(403).end();
    return;
  }
  if (request.method === "GET" && request.url === "/") {
    display(response, 200, saved ? "Calendar grant stored securely. You can close this tab." : "", !saved);
    return;
  }
  const rightPath = !saved && request.url === (client ? "/authorize" : "/client");
  if (request.method !== "POST" || !rightPath || request.headers.origin !== origin ||
      !(request.headers.cookie ?? "").split(/;\s*/).includes("clara-zoho-local=" + browserKey) ||
      request.headers["content-type"] !== "application/x-www-form-urlencoded" || exchanging) {
    response.writeHead(403).end();
    return;
  }

  let holdsExchange = false;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > limit) {
        response.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    const data = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
    if (data.get("state") !== browserKey || exchanging) {
      response.writeHead(403).end();
      return;
    }
    if (!client && request.url === "/client" && data.size === 3 &&
        syntax.test(data.get("id")?.trim() ?? "") && syntax.test(data.get("secret")?.trim() ?? "")) {
      client = { id: data.get("id").trim(), secret: data.get("secret").trim() };
      display(response, 200, "Existing client loaded. Enter only the fresh Calendar authorisation code.");
      return;
    }
    if (!client || request.url !== "/authorize" || data.size !== 2 || !syntax.test(data.get("code")?.trim() ?? "")) {
      display(response, 400, "Check the private fields and try again.");
      return;
    }
    holdsExchange = true;
    exchanging = true;
    await exchange(client, data.get("code").trim());
    client = undefined;
    saved = true;
    display(response, 200, "Calendar grant stored securely. You can close this tab.", false);
    console.log("Calendar grant stored securely. Owned default and isolated QA calendars verified.");
    setTimeout(() => server.close(), 1000);
  } catch (error) {
    if (error?.message === "Unverified orphan revocation") {
      client = undefined;
      display(response, 502, "The Calendar grant needs review before generating another code.", false);
      setTimeout(() => server.close(), 1000);
    } else {
      display(response, 502, "The grant could not be verified or saved. Use a fresh code for the existing Self Client.");
    }
  } finally {
    if (holdsExchange) exchanging = false;
  }
});
server.requestTimeout = 10000;
server.on("error", () => {
  console.error("The private authorisation page could not start. Check for another running setup session.");
  process.exitCode = 1;
});
server.listen(59572, "127.0.0.1", () => console.log("Private Zoho authorisation page ready at " + origin));
const expiry = setTimeout(() => {
  client = undefined;
  server.close();
}, 15 * 60 * 1000);
expiry.unref();
server.on("close", () => clearTimeout(expiry));
