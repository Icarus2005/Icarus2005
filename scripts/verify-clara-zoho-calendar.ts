import { zohoCalendarReader } from "../src/lib/claraBooking/zohoAvailability";

async function verify() {
  const { P2_QA_ZOHO_DC, P2_QA_ZOHO_CLIENT_ID, P2_QA_ZOHO_SECRET, P2_QA_ZOHO_REFRESH } = process.env;
  if (!P2_QA_ZOHO_DC || !P2_QA_ZOHO_CLIENT_ID || !P2_QA_ZOHO_SECRET || !P2_QA_ZOHO_REFRESH) {
    throw new Error("Run the private Windows Calendar verification script after local authorization.");
  }
  const provider = zohoCalendarReader({
    dataCenter: P2_QA_ZOHO_DC, clientId: P2_QA_ZOHO_CLIENT_ID, clientSecret: P2_QA_ZOHO_SECRET,
    refreshToken: P2_QA_ZOHO_REFRESH, organizer: "piero@arqonelabs.com",
  });
  const calendars = await provider.ownedCalendars();
  const existing = calendars.filter(calendar => calendar.isDefault);
  const qa = calendars.filter(calendar => calendar.name === "Clara P2 QA" && !calendar.isDefault);
  const start = Math.ceil(Date.now() / 1000) * 1000;
  await provider.busyTimes({ start, end: start + 60 * 60 * 1000 });
  console.log("Zoho authorized calendar list and free/busy reads verified.");
  console.log(existing.length === 1 ? "One owned default calendar found." : "Default calendar selection requires owner review.");
  console.log(qa.length === 1 ? "Separate Clara P2 QA calendar found." : "Separate Clara P2 QA calendar is not yet configured.");
}

verify().catch(() => {
  console.error("Zoho Calendar verification failed. Check the local grant, data center and Calendar read scopes.");
  process.exitCode = 1;
});
