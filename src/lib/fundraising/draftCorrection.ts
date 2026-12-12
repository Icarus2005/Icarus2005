import { FUNDRAISING_ROUNDS, ROUND_KEY, type Draft } from "./rules";

const legacyAsk = /\$[ \t]*300(?:,000|000|[ \t]*k)(?![\w,]|\.\d)|\bUSD[ \t]+300(?:,000|000|[ \t]*k)(?![\w,]|\.\d)/gi;
const currentAsk = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 0,
}).format(FUNDRAISING_ROUNDS[ROUND_KEY].targetUsd);

export function correctBrandSprkDraft(draft: Draft) {
  const subject = draft.subject.replace(legacyAsk, currentAsk);
  const body = draft.body.replace(legacyAsk, currentAsk);
  if (subject === draft.subject && body === draft.body) return draft;
  const round = FUNDRAISING_ROUNDS[ROUND_KEY];
  const roundLabel = /\bpre[- ]seed(?: round)?\b/gi;
  const revisedBody = body.replace(roundLabel, round.positioning);
  const context = [
    /\brunway\b/i.test(revisedBody) ? "" : `Our target runway is ${round.runwayMonths} months.`,
    revisedBody.toLowerCase().includes(round.description.toLowerCase()) ? "" : `BrandSprk is an ${round.description}.`,
    revisedBody.toLowerCase().includes("bootstrapped") ? "" : "We're bootstrapped and entering commercialization.",
  ].filter(Boolean).join(" ");
  const signOff = revisedBody.search(/\n\s*(?:best(?: regards)?|kind regards|regards|thanks|sincerely),?\s*\n/i);
  const insertion = signOff < 0 ? revisedBody.length : signOff;
  return {
    ...draft,
    subject: subject.replace(roundLabel, round.positioning),
    body: context ? `${revisedBody.slice(0, insertion).trimEnd()}\n\n${context}${revisedBody.slice(insertion)}` : revisedBody,
  };
}

export function hasLegacyBrandSprkAsk(text: string) {
  return text.replace(legacyAsk, "") !== text;
}
