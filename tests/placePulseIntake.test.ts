import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST } from "../src/app/api/intake/placepulse/route";
import { convertLeadToOpportunity } from "../src/lib/leadConversion";
import { prisma } from "../src/lib/prisma";
import { middleware } from "../src/middleware";

const endpoint = "https://crm.example.invalid/api/intake/placepulse";
const envBefore = { enabled: process.env.PLACEPULSE_CRM_INTAKE_ENABLED, secret: process.env.PLACEPULSE_CRM_INTAKE_SECRET, basic: process.env.CRM_ACCESS_PASSWORD };
const secret = randomBytes(32).toString("hex");
const now = new Date().toISOString();
const runId = randomUUID().slice(0, 8);
const email = `clara-consultant-${runId}@example.invalid`;
const consultancy = `QA Gulf Atlas Consulting ${runId}`;
const buyer = `QA Saudi Parcel ${runId}`;
const testEvents = new Set<string>();
const testAccounts = new Set<string>();
const testLeads = new Set<string>();

function enquiry(overrides: Record<string, unknown> = {}) {
  const eventId = randomUUID();
  testEvents.add(eventId);
  return {
    source: "placepulse-clara",
    eventId,
    schemaVersion: 1,
    submittedAt: now,
    consent: { version: "clara-p1b-v1", at: now },
    contact: { name: "Synthetic Consultant", email },
    visitorOrganisation: consultancy,
    representedOrganisation: buyer,
    relationship: "consultancy",
    sector: "Transport and logistics",
    market: "Saudi Arabia",
    businessChallenge: "Improve distribution planning",
    decisionObjective: "Compare candidate fulfilment locations",
    commercialIntent: "demo",
    demoAudience: "both",
    ...overrides,
  };
}

function signed(value: unknown, options: { timestamp?: number; signature?: string; body?: string } = {}) {
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  const body = options.body ?? JSON.stringify(value);
  const signature = options.signature ?? createHmac("sha256", secret).update(`v1\n${timestamp}\n${body}`).digest("hex");
  return new Request(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-placepulse-timestamp": timestamp, "x-placepulse-signature": signature },
    body,
  });
}

before(() => {
  process.env.PLACEPULSE_CRM_INTAKE_ENABLED = "true";
  process.env.PLACEPULSE_CRM_INTAKE_SECRET = secret;
  process.env.CRM_ACCESS_PASSWORD = "synthetic-middleware-test-password";
});

after(() => {
  for (const [key, value] of [
    ["PLACEPULSE_CRM_INTAKE_ENABLED", envBefore.enabled],
    ["PLACEPULSE_CRM_INTAKE_SECRET", envBefore.secret],
    ["CRM_ACCESS_PASSWORD", envBefore.basic],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("only the exact POST intake route is allowed past CRM Basic Auth", () => {
  assert.equal(middleware(new NextRequest(endpoint, { method: "POST" })).headers.get("x-middleware-next"), "1");
  for (const request of [
    new NextRequest(endpoint),
    new NextRequest(endpoint + "/other", { method: "POST" }),
    new NextRequest("https://crm.example.invalid/api/leads", { method: "POST" }),
  ]) {
    assert.equal(middleware(request).status, 401);
    assert.match(middleware(request).headers.get("WWW-Authenticate") ?? "", /^Basic/);
  }
});

test("rejects disabled receipt, bad signature, stale delivery, extra fields, missing consent and oversized bodies", async () => {
  process.env.PLACEPULSE_CRM_INTAKE_ENABLED = "false";
  assert.equal((await POST(signed(enquiry()))).status, 404);
  process.env.PLACEPULSE_CRM_INTAKE_ENABLED = "true";
  assert.equal((await POST(signed(enquiry(), { signature: "0".repeat(64) }))).status, 401);
  assert.equal((await POST(signed(enquiry(), { timestamp: Math.floor(Date.now() / 1000) - 301 }))).status, 401);
  assert.equal((await POST(signed(enquiry({ transcript: "Do not transfer this" })))).status, 400);
  assert.equal((await POST(signed(enquiry({ consent: null })))).status, 400);
  assert.equal((await POST(signed(enquiry({ commercialIntent: "unknown" })))).status, 400);
  assert.equal((await POST(signed(enquiry({ demoAudience: "somewhere" })))).status, 400);
  assert.equal((await POST(signed(enquiry({ relationship: "enterprise" })))).status, 400);
  assert.equal((await POST(signed(enquiry({ relationship: "enterprise", representedOrganisation: null })))).status, 400);
  assert.equal((await POST(signed(enquiry(), { body: " ".repeat(8193) }))).status, 413);
});

const database = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const disposable = database?.pathname === "/sprint4a_disposable_sprint4b_disposable" &&
  ["127.0.0.1", "clara-p1b-qa-crmdb"].includes(database.hostname);

describe("Clara CRM intake on disposable PostgreSQL", { skip: !disposable }, () => {
  after(async () => {
    const accounts = [...testAccounts];
    const receipts = await prisma.placePulseIntakeReceipt.findMany({
      where: { eventId: { in: [...testEvents] } }, select: { leadId: true },
    });
    for (const receipt of receipts) if (receipt.leadId) testLeads.add(receipt.leadId);
    await prisma.task.deleteMany({ where: { leadId: { in: [...testLeads] } } });
    await prisma.opportunity.deleteMany({ where: { accountId: { in: accounts } } });
    await prisma.placePulseIntakeReceipt.deleteMany({ where: { eventId: { in: [...testEvents] } } });
    await prisma.lead.deleteMany({ where: { id: { in: [...testLeads] } } });
    await prisma.contact.deleteMany({ where: { accountId: { in: accounts } } });
    await prisma.account.deleteMany({ where: { id: { in: accounts } } });
    await prisma.$disconnect();
  });

  test("concurrent signed deliveries create one NEW lead, replay a stable receipt and preserve existing contacts", async () => {
    const submitting = await prisma.account.create({ data: { name: consultancy } });
    testAccounts.add(submitting.id);
    const existing = await prisma.contact.create({
      data: { firstName: "Verified", lastName: "Consultant", email, accountId: submitting.id, title: "Partner" },
    });
    const request = enquiry();
    const responses = await Promise.all([POST(signed(request)), POST(signed(request)), POST(signed(request))]);
    assert.deepEqual(responses.map(response => response.status), [202, 202, 202]);
    const receipts = await Promise.all(responses.map(response => response.json()));
    assert.deepEqual(receipts[0], receipts[1]);
    assert.deepEqual(receipts[0], receipts[2]);
    assert.deepEqual(Object.keys(receipts[0]).sort(), ["eventId", "receiptId", "status"]);

    const receipt = await prisma.placePulseIntakeReceipt.findUniqueOrThrow({
      where: { id: receipts[0].receiptId }, include: { lead: true },
    });
    assert.equal(receipt.eventId, request.eventId);
    assert.equal(receipt.consentVersion, "clara-p1b-v1");
    assert.equal(receipt.consentedAt.toISOString(), now);
    const lead = receipt.lead!;
    assert.equal(await prisma.lead.count({ where: { email } }), 1);
    assert.equal(lead.primaryProduct, "PLACEPULSE");
    assert.equal(lead.status, "NEW");
    assert.equal(lead.score, null);
    assert.equal(lead.estimatedValue, null);
    assert.equal(lead.ownerId, null);
    assert.equal(lead.accountId, null);
    assert.equal(lead.primaryContactId, null);
    assert.equal(lead.convertedOpportunityId, null);
    assert.equal(lead.sourceDetail, "PlacePulse Clara / Request Access");
    assert.equal(lead.markets, "SA");
    assert.deepEqual(lead.placePulseDiscovery, {
      visitorOrganisation: consultancy, representedOrganisation: buyer, relationship: "consultancy",
      sector: request.sector, market: request.market, businessChallenge: request.businessChallenge,
      decisionObjective: request.decisionObjective, commercialIntent: request.commercialIntent, demoAudience: "both",
    });
    assert.ok(lead.notes?.includes(`Represented client: ${buyer}`));
    assert.deepEqual(await prisma.contact.findUniqueOrThrow({ where: { id: existing.id } }), existing);
    assert.deepEqual(await prisma.account.findUniqueOrThrow({ where: { id: submitting.id } }), submitting);
    assert.equal((await POST(signed({ ...request, representedOrganisation: "Different client" }))).status, 409);
    assert.equal((await POST(signed(Object.fromEntries(Object.entries(request).reverse())))).status, 202);

    const separate = await POST(signed(enquiry({ representedOrganisation: "Another synthetic client" })));
    assert.equal(separate.status, 202);
    assert.notEqual((await separate.json()).receiptId, receipt.id);
    assert.equal(await prisma.lead.count({ where: { email } }), 2);
  });

  test("attaches the immutable staff brief to a single unqualified lead", async () => {
    const demoBrief = {
      language: "ar",
      capabilities: ["Shortlist fulfilment locations"],
      films: ["Beyond the Last Mile (Arabic edition)"],
      evidence: ["Illustrative data only"],
      agenda: ["Walk through the buyer's decision"],
      questions: ["What data may the team share?"],
    };
    const input = enquiry({ schemaVersion: 2, demoBrief, contact: {
      name: "Synthetic Brief Owner", email: `brief-${runId}@example.invalid`,
    } });
    assert.equal((await POST(signed({ ...input, demoBrief: { ...demoBrief, transcript: "private" } }))).status, 400);
    assert.equal((await POST(signed({ ...input, demoBrief: { ...demoBrief, language: "unknown" } }))).status, 400);
    const responses = await Promise.all([
      POST(signed(input)),
      POST(signed({ ...input, demoBrief: Object.fromEntries(Object.entries(demoBrief).reverse()) })),
    ]);
    assert.deepEqual(responses.map(response => response.status), [202, 202]);
    const [first, second] = await Promise.all(responses.map(response => response.json()));
    assert.deepEqual(first, second);
    assert.deepEqual(Object.keys(first).sort(), ["eventId", "receiptId", "status"]);
    const saved = await prisma.placePulseIntakeReceipt.findUniqueOrThrow({
      where: { id: first.receiptId }, include: { lead: true },
    });
    const lead = saved.lead!;
    assert.equal(saved.schemaVersion, 2);
    assert.equal(lead.status, "NEW");
    assert.equal(lead.company, consultancy);
    assert.equal(lead.score, null);
    assert.equal(lead.convertedOpportunityId, null);
    const discovery = lead.placePulseDiscovery as Record<string, unknown>;
    assert.deepEqual(discovery.demoBrief, demoBrief);
    assert.equal(discovery.representedOrganisation, buyer);
    assert.equal(discovery.demoAudience, "both");
    assert.doesNotMatch(lead.notes!, /Arabic edition|Walk through/);
    assert.equal((await POST(signed({ ...input, demoBrief: { ...demoBrief, language: "en" } }))).status, 409);
    console.log("Isolated Clara P2 brief CRM receipt:", first.receiptId, "lead:", lead.id);
  });

  test("direct enterprise intake holds a regional market for review and delivers no linked records", async () => {
    const direct = enquiry({
      contact: { name: "Synthetic Enterprise", email: `clara-direct-${runId}@example.invalid` },
      visitorOrganisation: "QA Direct Enterprise", representedOrganisation: null, relationship: "enterprise",
      market: "GCC", demoAudience: "visitor_organisation",
    });
    const response = await POST(signed(direct));
    assert.equal(response.status, 202);
    const receipt = await prisma.placePulseIntakeReceipt.findUniqueOrThrow({
      where: { id: (await response.json()).receiptId }, include: { lead: true },
    });
    assert.equal(receipt.lead?.markets, "OTHER");
    assert.equal(receipt.lead?.accountId, null);
    assert.equal(receipt.lead?.primaryContactId, null);
    assert.equal(receipt.lead?.convertedOpportunityId, null);
    assert.equal((receipt.lead?.placePulseDiscovery as { market: string }).market, "GCC");

    // A deliberate deletion cannot make delayed delivery create a new lead.
    await prisma.lead.delete({ where: { id: receipt.leadId! } });
    const replay = await POST(signed(direct));
    assert.equal((await replay.json()).receiptId, receipt.id);
    assert.equal(await prisma.lead.count({ where: { email: direct.contact.email } }), 0);
  });

  test("human conversion requires qualification and an explicitly linked represented buyer", async () => {
    const request = enquiry({ contact: { name: "Synthetic Adviser", email: `adviser-${runId}@example.invalid` } });
    const accepted = await POST(signed(request));
    assert.equal(accepted.status, 202);
    const receipt = await prisma.placePulseIntakeReceipt.findUniqueOrThrow({
      where: { id: (await accepted.json()).receiptId },
    });
    const leadId = receipt.leadId!;
    await assert.rejects(convertLeadToOpportunity(leadId, {}), /Qualify this Clara enquiry/);
    await prisma.lead.update({ where: { id: leadId }, data: { status: "QUALIFIED" } });
    await assert.rejects(convertLeadToOpportunity(leadId, {}), /Link the verified buyer account/);

    const adviserAccount = await prisma.account.create({ data: { name: "QA Incorrect Buyer " + runId } });
    testAccounts.add(adviserAccount.id);
    const adviser = await prisma.contact.create({
      data: { firstName: "External", lastName: "Adviser", accountId: adviserAccount.id },
    });
    await prisma.lead.update({
      where: { id: leadId }, data: { accountId: adviserAccount.id, primaryContactId: adviser.id },
    });
    await assert.rejects(convertLeadToOpportunity(leadId, {}), /Link the verified buyer account/);

    await prisma.product.upsert({
      where: { key: "PLACEPULSE" }, update: {}, create: { key: "PLACEPULSE", name: "PlacePulse" },
    });
    const pipelineId = "pl_placepulse";
    await prisma.pipeline.upsert({
      where: { id: pipelineId }, update: { active: true },
      create: { id: pipelineId, productKey: "PLACEPULSE", name: "PlacePulse", active: true },
    });
    await prisma.pipelineStage.upsert({
      where: { pipelineId_key: { pipelineId, key: "IDENTIFIED" } }, update: { active: true },
      create: { id: `st_${pipelineId}_identified`, pipelineId, key: "IDENTIFIED", name: "Identified", order: 0 },
    });
    const account = await prisma.account.create({ data: { name: buyer, country: "SA" } });
    testAccounts.add(account.id);
    const buyerContact = await prisma.contact.create({
      data: { firstName: "Saudi", lastName: "Operator", email: `buyer-${runId}@example.invalid`, accountId: account.id },
    });
    await prisma.lead.update({ where: { id: leadId }, data: { accountId: account.id, primaryContactId: buyerContact.id } });
    const converted = await convertLeadToOpportunity(leadId, { nextTaskTitle: "Synthetic buyer review" });
    assert.equal(converted.accountId, account.id);
    assert.equal(converted.contactId, buyerContact.id);
    assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: leadId } })).email, request.contact.email);
  });
});
