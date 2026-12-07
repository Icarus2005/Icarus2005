/**
 * Fail-closed investor attachment selection.
 *
 * Document bytes and storage keys belong in the private CRM document store,
 * never in source control. This policy does not perform storage or upload.
 */
export type InvestorDocument = {
  id: string;
  roundKey: string;
  version: string;
  kind: "INVESTOR_TEASER" | "OTHER";
  approval: "APPROVED" | "DRAFT" | "RETIRED";
  storageState: "VERIFIED_PRIVATE" | "PENDING" | "MISSING";
  sha256: string | null;
};

export class PreferredInvestorDocumentUnavailable extends Error {
  constructor() {
    super("The approved, privately stored investor teaser is unavailable. Do not attach an earlier version.");
  }
}

/**
 * Only the exact owner-approved version is eligible. No implicit fallback
 * to older decks, other ventures, drafts, or unverified storage objects.
 * Callers must perform owner authorization and re-check object hash when
 * retrieving private bytes for attachment.
 */
export function preferredInvestorDocument(
  documents: readonly InvestorDocument[],
  roundKey: string,
  approvedVersion: string,
): InvestorDocument {
  const candidates = documents.filter(doc =>
    doc.roundKey === roundKey &&
    doc.kind === "INVESTOR_TEASER" &&
    doc.version === approvedVersion &&
    doc.approval === "APPROVED" &&
    doc.storageState === "VERIFIED_PRIVATE" &&
    typeof doc.sha256 === "string" &&
    /^[a-f0-9]{64}$/i.test(doc.sha256),
  );
  if (candidates.length !== 1) throw new PreferredInvestorDocumentUnavailable();
  return candidates[0];
}
