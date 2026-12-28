import assert from "node:assert/strict";
import { test } from "node:test";
import { demoDurationMs } from "../src/lib/claraBooking/availability";
import { zohoCalendarEvents, type DemoEventInput } from "../src/lib/claraBooking/zohoEvents";

const grant = {
  dataCenter: "com", clientId: "synthetic-client", clientSecret: "synthetic-secret",
  refreshToken: "synthetic-token", organizer: "organizer@example.invalid",
};
const calendar = "synthetic-calendar-id";
const uid = "synthetic-event-uid@zoho.example";
const reference = "5ea28454-3a35-4a3d-8e67-bc24cfaf4181";
const start = Date.parse("2027-01-05T08:00:00Z");
const input: DemoEventInput = {
  reference, start, end: start + demoDurationMs, language: "en",
  participants: ["consultancy@example.invalid", "represented-client@example.invalid"],
};
const parts = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, "");

function providerEvent(details: DemoEventInput, override = {}) {
  return {
    uid, caluid: calendar, etag: "1776711481015", organizer: grant.organizer, role: "organizer",
    description: "30-minute PlacePulse demonstration. Booking reference " + details.reference,
    dateandtime: { start: parts(details.start), end: parts(details.end) },
    attendees: details.participants.map(email => ({ email })),
    ...override,
  };
}

test("uses one create and Zoho readback after a lost response, with joint attendees and no internal notes", async () => {
  const methods: string[] = [];
  const provider = zohoCalendarEvents(grant, calendar, async (url, init) => {
    const target = new URL(String(url));
    if (target.pathname.endsWith("/token")) return Response.json({ access_token: "fixture" });
    assert.equal(target.origin, "https://calendar.zoho.com");
    methods.push(init!.method!);
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body.attendees, input.participants.map(email => ({ email })));
      assert.equal(body.notify_attendee, "1");
      assert.equal(body.dateandtime.start, "20270105T080000");
      assert.match(body.description, /^30-minute PlacePulse demonstration\. Booking reference /);
      assert.equal("businessChallenge" in body, false);
      throw new Error("Synthetic lost provider response");
    }
    assert.equal(target.searchParams.get("caluid"), calendar);
    assert.ok(target.searchParams.get("start"));
    return Response.json({ events: [providerEvent(input)] });
  });
  assert.deepEqual(await provider.create(input), { status: "confirmed", eventId: uid, etag: "1776711481015" });
  assert.deepEqual(methods, ["POST", "GET"]);
});

test("cannot confirm a mismatch in organizer, calendar, times, or participants", async () => {
  for (const changes of [
    { organizer: "wrong@example.invalid" }, { caluid: "different-calendar-id" },
    { dateandtime: { start: "20270105T080000Z", end: "20270105T090000Z" } },
    { attendees: [{ email: input.participants[0] }] },
  ]) {
    const provider = zohoCalendarEvents(grant, calendar, async url => String(url).includes("/token")
      ? Response.json({ access_token: "fixture" })
      : Response.json({ events: [providerEvent(input, changes)] }));
    assert.deepEqual(await provider.create(input), { status: "unverified" });
  }
});

test("reschedules and cancels only a matching event using the read-back ETag", async () => {
  let current = input;
  const methods: string[] = [];
  const provider = zohoCalendarEvents(grant, calendar, async (url, init) => {
    const target = new URL(String(url));
    if (target.pathname.endsWith("/token")) return Response.json({ access_token: "fixture" });
    methods.push(init!.method!);
    if (init?.method === "GET") {
      assert.equal(target.searchParams.get("uid"), uid);
      return Response.json({ events: [providerEvent(current)] });
    }
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.uid, uid);
      assert.equal(body.etag, "1776711481015");
      assert.equal(body.dateandtime.start, "20270105T090000");
      current = { ...input, start: input.start + 3600000, end: input.end + 3600000 };
      return Response.json({ events: [providerEvent(current)] });
    }
    assert.equal(init?.method, "DELETE");
    assert.deepEqual(JSON.parse(target.searchParams.get("eventdata") ?? ""), {
      uid, etag: "1776711481015", notify_attendee: "1",
    });
    return Response.json({ events: [{ uid, caluid: calendar, estatus: "deleted" }] });
  });
  const next = { start: input.start + 3600000, end: input.end + 3600000 };
  assert.equal((await provider.reschedule(uid, input, next)).status, "confirmed");
  assert.deepEqual(await provider.cancel(uid, input), { status: "unverified" });
  assert.equal((await provider.cancel(uid, { ...input, ...next })).status, "cancelled");
  assert.deepEqual(methods, ["GET", "PUT", "GET", "GET", "GET", "DELETE"]);
});
