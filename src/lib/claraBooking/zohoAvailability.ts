import type { TimeRange } from "./availability.ts";

export type ZohoGrant = {
  dataCenter: string; clientId: string; clientSecret: string; refreshToken: string; organizer: string;
};

const domains = ["com", "eu", "in", "com.au", "jp", "ca", "sa", "ae"];
const calendarIdFormat = /^[A-Za-z0-9_=-]{12,128}$/;
const hostEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const compact = (time: number) => new Date(time).toISOString().replace(/[-:]|\.\d{3}/g, "");

function instant(value: unknown) {
  if (typeof value !== "string") return NaN;
  const parsed = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!parsed) return NaN;
  const [, year, month, day, hour, minute, second] = parsed;
  const time = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
  return Number.isFinite(time) && compact(time) === value ? time : NaN;
}

export function createZohoCalendarRequest(grant: ZohoGrant, fetcher: typeof fetch = fetch) {
  if (!domains.includes(grant.dataCenter) || !hostEmail.test(grant.organizer) ||
      !grant.clientId || !grant.clientSecret || !grant.refreshToken) throw new Error("Zoho Calendar is unconfigured");
  const accounts = `https://accounts.zoho.${grant.dataCenter}`;
  const origin = `https://calendar.zoho.${grant.dataCenter}`;
  let token: Promise<string> | undefined;

  async function json(url: string, request: RequestInit): Promise<Record<string, unknown>> {
    const response = await fetcher(url, { ...request, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Zoho Calendar request failed with status " + response.status);
    const result = await response.json();
    if (!result || typeof result !== "object" || Array.isArray(result) || result.error) {
      throw new Error("Zoho Calendar did not return a usable response");
    }
    return result;
  }

  async function accessToken() {
    const result = await json(accounts + "/oauth/v2/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token", client_id: grant.clientId,
        client_secret: grant.clientSecret, refresh_token: grant.refreshToken,
      }),
    });
    if (typeof result.access_token !== "string" || !result.access_token) throw new Error("Zoho Calendar grant was not accepted");
    return result.access_token;
  }

  return async function calendarRequest(
    method: "GET" | "POST" | "PUT" | "DELETE", path: string,
    query: Record<string, string> = {}, body?: Record<string, unknown>,
  ) {
    if (!/^\/api\/v[12]\//.test(path) || path.includes("?") || path.includes("#")) throw new Error("Invalid Zoho request path");
    token ??= accessToken();
    return json(origin + path + "?" + new URLSearchParams(query), {
      method,
      headers: {
        Authorization: "Zoho-oauthtoken " + await token, Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  };
}

export function zohoCalendarReader(grant: ZohoGrant, fetcher: typeof fetch = fetch) {
  const request = createZohoCalendarRequest(grant, fetcher);
  return {
    async ownedCalendars() {
      const result = await request("GET", "/api/v2/calendars", { category: "own" });
      if (!Array.isArray(result.calendars)) throw new Error("Zoho Calendar returned no calendar list");
      return result.calendars.flatMap((row: {
        uid?: unknown; name?: unknown; isdefault?: unknown; privilege?: unknown; status?: unknown;
      } | null) => row?.privilege === "owner" && row.status === true && typeof row.uid === "string" &&
        calendarIdFormat.test(row.uid) && typeof row.name === "string"
          ? [{ id: row.uid, name: row.name, isDefault: row.isdefault === true }]
          : []);
    },
    async busyTimes(range: TimeRange) {
      if (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end <= range.start ||
          range.end - range.start > 14 * 24 * 60 * 60 * 1000) throw new Error("Invalid availability window");
      const result = await request("GET", "/api/v2/calendars/freebusy", {
        uemail: grant.organizer, sdate: compact(range.start), edate: compact(range.end), ftype: "eventbased",
      });
      if (!Array.isArray(result.freebusy)) throw new Error("Zoho Calendar did not confirm availability");
      return result.freebusy.flatMap((row: { startTime?: unknown; endTime?: unknown; fbtype?: unknown } | null) => {
        const start = instant(row?.startTime);
        const end = instant(row?.endTime);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end ||
            !["busy", "free", "tentative", "unavailable"].includes(row?.fbtype as string)) {
          throw new Error("Zoho Calendar returned an invalid availability interval");
        }
        return row?.fbtype === "free" ? [] : [{ start, end }];
      });
    },
  };
}
