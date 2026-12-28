import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { parseDemoBrief, type DemoBrief } from "./placePulseDemoBrief";

const source = "placepulse-clara";
const consentVersion = "clara-p1b-v1";
const relationships = ["enterprise", "consultancy", "intermediary", "strategic_partner"] as const;
const intents = ["exploring", "demo", "pilot", "pricing", "proposal", "procurement", "partnership"] as const;
const audiences = ["visitor_organisation", "represented_organisation", "both"] as const;
const intakeFields = [
  "source", "eventId", "schemaVersion", "submittedAt", "consent", "contact",
  "visitorOrganisation", "representedOrganisation", "relationship", "sector", "market",
  "businessChallenge", "decisionObjective", "commercialIntent", "demoAudience",
] as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Intake = {
  source: typeof source;
  eventId: string;
  schemaVersion: 1 | 2;
  demoBrief?: DemoBrief;
  submittedAt: string;
  consent: { version: typeof consentVersion; at: string };
  contact: { name: string; email: string };
  visitorOrganisation: string;
  representedOrganisation: string | null;
  relationship: (typeof relationships)[number] | null;
  sector: string | null;
  market: string;
  businessChallenge: string | null;
  decisionObjective: string | null;
  commercialIntent: (typeof intents)[number] | null;
  demoAudience: (typeof audiences)[number] | null;
};

function record<K extends string>(value: unknown, keys: readonly K[]): Record<K, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<K, unknown>;
  return Object.keys(candidate).length === keys.length &&
    keys.every(key => Object.prototype.hasOwnProperty.call(candidate, key)) ? candidate : null;
}

function plainText(value: unknown, max = 200): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max &&
    value === value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value);
}

function nullableText(value: unknown): value is string | null {
  return value === null || plainText(value);
}

function nullableOption<T extends string>(value: unknown, options: readonly T[]): value is T | null {
  return value === null || options.some(option => option === value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

export function parsePlacePulseIntake(value: unknown): Intake | null {
  const v1 = record(value, intakeFields);
  const v2 = record(value, [...intakeFields, "demoBrief"]);
  const version = v1?.schemaVersion === 1 ? 1 : v2?.schemaVersion === 2 ? 2 : null;
  const body = version === 1 ? v1 : v2;
  if (!version || body?.source !== source ||
      typeof body.eventId !== "string" || !uuid.test(body.eventId) ||
      !isTimestamp(body.submittedAt)) return null;

  const consent = record(body.consent, ["version", "at"]);
  const contact = record(body.contact, ["name", "email"]);
  if (consent?.version !== consentVersion || !isTimestamp(consent.at) ||
      Date.parse(consent.at) > Date.parse(body.submittedAt) ||
      !plainText(contact?.name) || !plainText(contact.email, 254) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) return null;

  if (!plainText(body.visitorOrganisation) || !plainText(body.market) ||
      !nullableText(body.representedOrganisation) || !nullableOption(body.relationship, relationships) ||
      !nullableText(body.sector) || !nullableText(body.businessChallenge) ||
      !nullableText(body.decisionObjective) || !nullableOption(body.commercialIntent, intents) ||
      !nullableOption(body.demoAudience, audiences)) return null;
  if (body.relationship === "enterprise" && (body.representedOrganisation ||
      body.demoAudience === "represented_organisation" || body.demoAudience === "both")) return null;

  const demoBrief = version === 2 ? parseDemoBrief(v2?.demoBrief) : null;
  if (version === 2 && !demoBrief) return null;

  // Build in a fixed field order, so formatting and key order do not affect replay.
  return {
    source,
    eventId: body.eventId.toLowerCase(),
    schemaVersion: version,
    submittedAt: body.submittedAt,
    consent: { version: consentVersion, at: consent.at },
    contact: { name: contact.name, email: contact.email.toLowerCase() },
    visitorOrganisation: body.visitorOrganisation,
    representedOrganisation: body.representedOrganisation,
    relationship: body.relationship,
    sector: body.sector,
    market: body.market,
    businessChallenge: body.businessChallenge,
    decisionObjective: body.decisionObjective,
    commercialIntent: body.commercialIntent,
    demoAudience: body.demoAudience,
    ...(demoBrief ? { demoBrief } : {}),
  };
}

function marketCode(market: string): string {
  const label = market.normalize("NFKC").toLowerCase();
  if (/^(?:sa|ksa|saudi arabia(?: \(ksa\))?|المملكة العربية السعودية|السعودية)$/u.test(label)) return "SA";
  if (/^(?:ae|uae|united arab emirates(?: \(uae\))?|الإمارات العربية المتحدة|الإمارات)$/u.test(label)) return "AE";
  const markets: Record<string, string> = { qatar: "QA", kuwait: "KW", bahrain: "BH", oman: "OM", egypt: "EG", jordan: "JO" };
  return Object.hasOwn(markets, label) ? markets[label] : "OTHER";
}

function leadFromIntake(input: Intake): Prisma.LeadCreateInput {
  const discovery = {
    visitorOrganisation: input.visitorOrganisation,
    representedOrganisation: input.representedOrganisation,
    relationship: input.relationship,
    sector: input.sector,
    market: input.market,
    businessChallenge: input.businessChallenge,
    decisionObjective: input.decisionObjective,
    commercialIntent: input.commercialIntent,
    demoAudience: input.demoAudience,
  };
  const summary = [
    ["Submitting organisation", discovery.visitorOrganisation],
    ["Relationship", discovery.relationship?.replaceAll("_", " ")],
    ["Represented client", discovery.representedOrganisation],
    ["Sector", discovery.sector],
    ["Market as submitted", discovery.market],
    ["Business challenge", discovery.businessChallenge],
    ["Decision objective", discovery.decisionObjective],
    ["Commercial intent", discovery.commercialIntent],
    ["Intended demo audience", discovery.demoAudience?.replaceAll("_", " ")],
  ].filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join("\n");

  return {
    name: input.contact.name,
    email: input.contact.email,
    company: input.visitorOrganisation,
    markets: marketCode(input.market),
    sector: input.sector,
    primaryProduct: "PLACEPULSE",
    sourceType: "WEBSITE",
    sourceDetail: "PlacePulse Clara / Request Access",
    salesMotion: "INBOUND",
    status: "NEW",
    notes: `Clara discovery summary\n${summary}`,
    placePulseDiscovery: { ...discovery, ...(input.demoBrief ? { demoBrief: input.demoBrief } : {}) },
  };
}

type ReceiptResult = { status: "received"; eventId: string; receiptId: string } | { status: "conflict" };
const receiptFields = { id: true, payloadFingerprint: true } as const;

export async function acceptPlacePulseIntake(input: Intake): Promise<ReceiptResult> {
  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const key = { source_eventId: { source: input.source, eventId: input.eventId } };
  const accept = (existing: { id: string; payloadFingerprint: string }): ReceiptResult =>
    existing.payloadFingerprint === fingerprint
      ? { status: "received", eventId: input.eventId, receiptId: existing.id }
      : { status: "conflict" };

  try {
    return await prisma.$transaction(async tx => {
      const existing = await tx.placePulseIntakeReceipt.findUnique({ where: key, select: receiptFields });
      if (existing) return accept(existing);

      const lead = await tx.lead.create({ data: leadFromIntake(input), select: { id: true } });
      const receipt = await tx.placePulseIntakeReceipt.create({
        data: {
          id: randomUUID(),
          source: input.source,
          eventId: input.eventId,
          payloadFingerprint: fingerprint,
          schemaVersion: input.schemaVersion,
          submittedAt: new Date(input.submittedAt),
          consentVersion: input.consent.version,
          consentedAt: new Date(input.consent.at),
          leadId: lead.id,
        },
        select: receiptFields,
      });
      return accept(receipt);
    });
  } catch (error) {
    // A concurrent winner committed a receipt. The losing transaction rolled
    // back its provisional lead before this read.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.placePulseIntakeReceipt.findUnique({ where: key, select: receiptFields });
      if (existing) return accept(existing);
    }
    throw error;
  }
}
