# PlacePulse Clara intake

The intake is enabled only when `PLACEPULSE_CRM_INTAKE_ENABLED=true` and `PLACEPULSE_CRM_INTAKE_SECRET` is a dedicated 64-character lowercase hex secret. Configure both in the existing Netlify Functions scope. Keep the separate shared CRM access password configured on the staff application.

The one exception to CRM Basic Auth is the exact `POST /api/intake/placepulse` receiver. It validates a version 1 consent-bearing JSON document with an 8 KiB bound, a fresh timestamp and a constant-time signature check. Sign the raw UTF-8 bytes using HMAC-SHA256 with the UTF-8 secret string and the prefix `v1\n<Unix seconds>\n`. Send the timestamp in `x-placepulse-timestamp` and the lowercase hex signature in `x-placepulse-signature`. The receiver accepts at most 300 seconds of clock skew. Do not use either credential from a browser or share it with ElevenLabs.

A committed lead and receipt produce `202` with `status: "received"`, the originating `eventId` and an opaque `receiptId`. Replays of the same canonical payload return the original receipt. Reusing an event ID with different details returns `409`. A database failure returns `503` for bounded retry by PlacePulse. Review configuration and credentials before redriving failed events. Do not regenerate an ID to retry a delivery.

Each accepted event creates a new, unassigned PlacePulse lead in the NEW queue, with no score, contact association, account association or opportunity. Search by `PlacePulse Clara / Request Access` in the leads source details. The prospect and submitting organisation appear in the ordinary lead fields. The notes contain a labelled summary for staff, and the originally submitted business fields are stored in the lead’s `placePulseDiscovery` JSON. Intake does not edit an existing verified record. A second enquiry from the same consultancy can legitimately create another lead. Ticket receipts survive deliberate lead deletion so a later delivery cannot recreate a deleted lead. Receipts keep the digest, source identifiers and server-side consent metadata apart from the lead and its personal details.

For a represented buyer, staff must qualify the lead and explicitly associate the buyer account and an authorised buyer contact as primary before converting. The submitting contact and their consultancy stay separate. The standard lead form does not yet offer account and primary-contact selection. Use the existing authenticated lead update workflow with reviewed account and contact IDs, or leave the enquiry as a lead for review. Company-name aliases and unidentified represented buyers require manual review before the guard can verify the match. Country codes `SA` and `AE` and known regional labels map to current CRM market codes, with ambiguous or regional markets held as Other alongside the original submitted wording.

Run `node --import tsx --test tests/placePulseIntake.test.ts` for protocol and conversion checks. Database-backed cases run only for the local disposable CRM CI or P1B database. Deploy the additive Prisma migration through the existing CRM Netlify production build after isolated acceptance, then enable PlacePulse delivery only after verifying the receiver.

## P2 draft sales brief

The candidate accepts a version 2 document with one additional demoBrief field while preserving the exact version 1 shape and its fingerprint. The immutable brief is derived upstream from the published catalogue and consented discovery. It is stored in the structured discovery record and rendered in the authenticated lead detail view. Ordinary lead notes retain the existing P1B summary for established workflows.

Deploy a v2-capable CRM receiver before the sender is permitted to queue v2. Disable new v2 emission first on rollback and keep the compatible receiver available until queued v2 events are reconciled. The draft does not enable live calendar mutations.

### Private owner authorisation

Run scripts/authorize-clara-zoho-calendar.ps1 to start the loopback-only setup page in an interactive desktop session. Open the URL it prints. The approved existing Self Client can be staged in the page's masked fields once, then the owner enters a fresh Calendar-only code. The local helper sends it directly to Zoho over HTTPS, checks for the owned default and isolated QA calendars, and persists the Calendar grant using Windows DPAPI. It does not read the existing Netlify credentials, change the Mail grant, or write to any calendar. The grant setup does not independently establish the authenticated organiser's email. Verify the tenant's expected calendar and organiser before live writes.

The temporary listener expires in 15 minutes and closes after successful capture. No authorization credentials pass through CLI arguments or logs. The browser regression at tests/runtime/claraZohoAuthorisation.test.ts covers the private two-stage flow and origin check with synthetic inputs.
