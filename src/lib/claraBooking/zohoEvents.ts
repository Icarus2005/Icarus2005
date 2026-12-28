import { demoDurationMs, type TimeRange } from "./availability";
import { createZohoCalendarRequest, type ZohoGrant } from "./zohoAvailability";

export type DemoEventInput = TimeRange & {
  reference: string;
  participants: readonly string[];
  language: "en" | "ar";
};

type ConfirmedEvent = { status: "confirmed"; eventId: string; etag: string };
type EventLookup = ConfirmedEvent | { status: "unverified" };
type ProviderEvent = {
  caluid?: unknown; uid?: unknown; etag?: unknown; organizer?: unknown; role?: unknown;
  description?: unknown; dateandtime?: { start?: unknown; end?: unknown };
  attendees?: Array<{ email?: unknown } | null>; estatus?: unknown;
};

const uid = /^[A-Za-z0-9_=@.-]{12,180}$/;
const referenceFormat = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mailbox = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const eventPath = "/api/v2/events";
const unverified = { status: "unverified" } as const;

const wireDate = (epoch: number) => new Date(epoch).toISOString().replace(/[-:]|\.\d{3}/g, "");
const eventMarker = (id: string) => "Booking reference " + id;

function providerTime(value: unknown) {
  if (typeof value !== "string") return NaN;
  const parts = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z|[+-]\d{4})$/);
  if (!parts) return NaN;
  const [,y,m,d,h,min,s,offset] = parts;
  return Date.parse(`${y}-${m}-${d}T${h}:${min}:${s}${offset === "Z" ? offset : offset.slice(0,3) + ":" + offset.slice(3)}`);
}

function validated(input: DemoEventInput, organizer: string) {
  const emails = input.participants.map(value => value.trim().toLowerCase());
  if (!referenceFormat.test(input.reference) || !Number.isSafeInteger(input.start) || input.start % 1000 !== 0 ||
      input.end - input.start !== demoDurationMs || !emails.length || emails.length > 10 ||
      new Set(emails).size !== emails.length || emails.some(email => email === organizer || email.length > 254 || !mailbox.test(email)) ||
      !["en", "ar"].includes(input.language)) throw new Error("Invalid confirmed demonstration details");
  return { ...input, participants: emails };
}

export function zohoCalendarEvents(grant: ZohoGrant, calendarId: string, fetcher: typeof fetch = fetch) {
  if (!uid.test(calendarId)) throw new Error("Invalid Zoho calendar target");
  const organizer = grant.organizer.toLowerCase();
  const request = createZohoCalendarRequest(grant, fetcher);

  function verify(row: ProviderEvent | undefined, expected: DemoEventInput): ConfirmedEvent | null {
    const eventId = row?.uid;
    const etag = row?.etag === undefined ? "" : String(row.etag);
    if (typeof eventId !== "string" || !uid.test(eventId) || !/^\d{6,20}$/.test(etag) ||
        row?.caluid !== calendarId || typeof row.organizer !== "string" || row.organizer.toLowerCase() !== organizer ||
        row.role !== "organizer" || row.estatus === "deleted" ||
        typeof row.description !== "string" || !row.description.includes(eventMarker(expected.reference)) ||
        providerTime(row.dateandtime?.start) !== expected.start || providerTime(row.dateandtime?.end) !== expected.end ||
        !Array.isArray(row.attendees)) return null;
    const actual = row.attendees.filter(attendee => attendee?.email !== undefined)
      .map(attendee => String(attendee!.email).toLowerCase()).filter(email => email !== organizer).sort();
    const approved = [...expected.participants].sort();
    if (actual.length !== approved.length || actual.some((email, index) => email !== approved[index])) return null;
    return { status: "confirmed", eventId, etag };
  }

  function exactEvent(rows: unknown, expected: DemoEventInput): ConfirmedEvent | null {
    if (!Array.isArray(rows)) return null;
    const matches = rows.flatMap(row => {
      const validatedEvent = verify(row as ProviderEvent | undefined, expected);
      return validatedEvent ? [validatedEvent] : [];
    });
    return matches.length === 1 ? matches[0] : null;
  }

  async function lookup(expected: DemoEventInput, eventId?: string): Promise<EventLookup> {
    try {
      const query = eventId
        ? { caluid: calendarId, uid: eventId }
        : { caluid: calendarId, start: wireDate(expected.start - 60_000), end: wireDate(expected.end + 60_000) };
      const record = await request("GET", eventPath, query);
      const matched = exactEvent(record.events, expected);
      return matched && (!eventId || matched.eventId === eventId) ? matched : unverified;
    } catch {
      return unverified;
    }
  }

  function invitation(input: DemoEventInput) {
    return {
      caluid: calendarId,
      title: input.language === "ar" ? "عرض PlacePulse التوضيحي" : "PlacePulse demonstration",
      description: "30-minute PlacePulse demonstration. " + eventMarker(input.reference),
      attendees: input.participants.map(email => ({ email })),
      notify_attendee: "1",
      isprivate: "true",
      isallday: "false",
      transparency: "0",
      dateandtime: { start: wireDate(input.start).slice(0, -1), end: wireDate(input.end).slice(0, -1), timezone: "UTC" },
    };
  }

  return {
    reconcile(input: DemoEventInput) {
      return lookup(validated(input, organizer));
    },
    // Call only once after acquiring the durable booking reservation. A network failure requires readback, not another POST.
    async create(input: DemoEventInput) {
      const expected = validated(input, organizer);
      try {
        const result = await request("POST", eventPath, {}, invitation(expected));
        if (Array.isArray(result.events) && result.events.length === 1 && typeof result.events[0]?.uid === "string" &&
            uid.test(result.events[0].uid)) return lookup(expected, result.events[0].uid);
      } catch {
        // The provider may have committed the event before the response was lost.
      }
      return lookup(expected);
    },
    async reschedule(eventId: string, current: DemoEventInput, next: TimeRange) {
      if (!uid.test(eventId)) return unverified;
      const expected = validated(current, organizer);
      const replacement = validated({ ...current, ...next }, organizer);
      const identity = await lookup(expected, eventId);
      if (identity.status !== "confirmed") return unverified;
      try {
        await request("PUT", eventPath, {}, { ...invitation(replacement), uid: eventId, etag: identity.etag });
      } catch {
        // Only read back the new time after an ambiguous result.
      }
      return lookup(replacement, eventId);
    },
    async cancel(eventId: string, current: DemoEventInput) {
      if (!uid.test(eventId)) return unverified;
      const identity = await lookup(validated(current, organizer), eventId);
      if (identity.status !== "confirmed") return unverified;
      try {
        const path = "/api/v1/calendars/" + encodeURIComponent(calendarId) + "/events/" + encodeURIComponent(eventId);
        const result = await request("DELETE", path, {
          eventdata: JSON.stringify({ uid: eventId, etag: identity.etag, notify_attendee: "1" }),
        });
        const matches = Array.isArray(result.events) && result.events.length === 1 && result.events[0]?.uid === eventId &&
          result.events[0]?.caluid === calendarId && result.events[0]?.estatus === "deleted";
        return matches ? { status: "cancelled" as const, eventId } : unverified;
      } catch {
        return unverified;
      }
    },
  };
}
