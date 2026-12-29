import assert from "node:assert/strict";
import test from "node:test";
import { preferredInvestorDocument, PreferredInvestorDocumentUnavailable, type InvestorDocument } from "../src/lib/fundraising/documentPreference";

const hash = "a".repeat(64);
const doc = (version: string, overrides: Partial<InvestorDocument> = {}): InvestorDocument => ({
  id: version, roundKey: "brandsprk-preseed-2026", version,
  kind: "INVESTOR_TEASER", approval: "APPROVED",
  storageState: "VERIFIED_PRIVATE", sha256: hash, ...overrides,
});

test("requires the exact approved version and never silently falls back to old decks", () => {
  assert.equal(preferredInvestorDocument([doc("V04"), doc("V07")], "brandsprk-preseed-2026", "V07").id, "V07");
  assert.throws(() => preferredInvestorDocument([doc("V04")], "brandsprk-preseed-2026", "V07"), PreferredInvestorDocumentUnavailable);
});

test("rejects unverified, draft, cross-venture and hashless documents", () => {
  const invalid = [
    doc("V07", { storageState: "PENDING" }),
    doc("V07", { approval: "DRAFT" }),
    doc("V07", { roundKey: "placepulse-preseed-2026" }),
    doc("V07", { sha256: null }),
  ];
  for (const item of invalid) assert.throws(
    () => preferredInvestorDocument([doc("V04"), item], "brandsprk-preseed-2026", "V07"),
    PreferredInvestorDocumentUnavailable,
  );
});

test("rejects ambiguous duplicate approval records", () => {
  assert.throws(() => preferredInvestorDocument([doc("V07"), doc("V07", { id: "duplicate" })], "brandsprk-preseed-2026", "V07"), PreferredInvestorDocumentUnavailable);
});
