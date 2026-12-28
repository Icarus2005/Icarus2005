import assert from "node:assert/strict";
import { test } from "node:test";
import { demoDurationMs, demoSlotLabel, offerDemoSlots } from "../src/lib/claraBooking/availability";
import { zohoCalendarReader } from "../src/lib/claraBooking/zohoAvailability";

const syntheticGrant = {
  dataCenter: "com", organizer: "organizer@example.invalid",
  clientId: "synthetic client", clientSecret: "synthetic secret", refreshToken: "synthetic refresh",
};
const start = Date.parse("2026-12-28T04:00:00Z");
const range = { start, end: start + 5 * 60 * 60 * 1000 };
const hours = [{ day: 1 as const, startMinute: 9 * 60, endMinute: 12 * 60 }];

test("offers three half-hour slots in the host working window, respecting UTC busy intervals", () => {
  const slots = offerDemoSlots(range, [{ start: start + 60 * 60 * 1000, end: start + 2 * 60 * 60 * 1000 }], hours, start);
  assert.deepEqual(slots.map(slot => new Date(slot.start).toISOString()), [
    "2026-12-28T06:00:00.000Z", "2026-12-28T06:30:00.000Z", "2026-12-28T07:00:00.000Z",
  ]);
  assert.ok(slots.every(slot => slot.end - slot.start === demoDurationMs));
  assert.match(demoSlotLabel(slots[0].start, "Asia/Riyadh", "en"), /09:00.*GMT\+3/);
  assert.match(demoSlotLabel(slots[0].start, "Asia/Riyadh", "ar"), /[\p{Script=Arabic}]/u);
  assert.match(demoSlotLabel(Date.parse("2026-07-06T14:00:00Z"), "Europe/London", "en"), /15:00.*GMT\+1/);
  assert.deepEqual(offerDemoSlots(range, [range], hours, start), []);
  assert.deepEqual(offerDemoSlots(range, [], [], start), []);
});

test("Zoho reader targets the approved provider and filters metadata from busy results", async () => {
  let tokenExchanges = 0;
  const provider = zohoCalendarReader(syntheticGrant, async (url, init) => {
    assert.equal(init?.redirect, "error");
    const target = new URL(String(url));
    if (target.pathname === "/oauth/v2/token") {
      assert.equal(target.origin, "https://accounts.zoho.com");
      assert.equal(target.search, "");
      tokenExchanges++;
      return Response.json({ access_token: "synthetic-type-token" });
    }
    assert.equal(target.origin, "https://calendar.zoho.com");
    assert.equal(new Headers(init?.headers).get("authorization"), "Zoho-oauthtoken synthetic-type-token");
    if (target.pathname === "/api/v2/calendars") {
      return Response.json({ calendars: [
        { uid: "synthetic-calendar-id", name: "Clara P2 QA", privilege: "owner", status: true },
        { uid: "synthetic-calendar-shared", name: "Shared", privilege: "editor", status: true },
      ] });
    }
    assert.equal(target.pathname, "/api/v2/calendars/freebusy");
    assert.equal(target.searchParams.get("uemail"), syntheticGrant.organizer);
    assert.equal(target.searchParams.get("sdate"), "20261228T040000Z");
    return Response.json({ freebusy: [
      { startTime: "20261228T050000Z", endTime: "20261228T060000Z", fbtype: "busy", title: "internal details" },
      { startTime: "20261228T060000Z", endTime: "20261228T070000Z", fbtype: "free" },
    ] });
  });
  const [calendars, busy] = await Promise.all([provider.ownedCalendars(), provider.busyTimes(range)]);
  assert.deepEqual(calendars, [{ id: "synthetic-calendar-id", name: "Clara P2 QA", isDefault: false }]);
  assert.deepEqual(busy, [{ start: Date.parse("2026-12-28T05:00:00Z"), end: Date.parse("2026-12-28T06:00:00Z") }]);
  assert.equal(tokenExchanges, 1);
});

test("availability fails closed on provider rejection or invalid intervals", async () => {
  for (const rejected of [
    () => Response.json({ error: [{ error_code: "INVALID_OAUTHTOKEN" }] }, { status: 401 }),
    () => Response.json({ error: [{ error_code: "INVALID_OAUTHSCOPE" }] }),
    () => Response.json({ freebusy: [{ startTime: "20260230T050000Z", endTime: "20261228T060000Z", fbtype: "busy" }] }),
  ]) {
    const provider = zohoCalendarReader(syntheticGrant, async url => String(url).includes("/token")
      ? Response.json({ access_token: "synthetic" }) : rejected());
    await assert.rejects(provider.busyTimes(range), /Zoho Calendar/);
  }
});
