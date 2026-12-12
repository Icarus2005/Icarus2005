import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { planContactImport } from "@/lib/contactImport";
import { detectHeaderMismatch } from "@/lib/importSchemas";

async function prepare(tx: Prisma.TransactionClient, rows: Record<string, string>[]) {
  const [accounts, contacts] = await Promise.all([
    tx.account.findMany({ select: { id: true, name: true } }),
    tx.contact.findMany({ select: { id: true, firstName: true, lastName: true, email: true, accountId: true } }),
  ]);
  return planContactImport(rows,
    new Map(accounts.map(a => [a.name.toLowerCase().trim(), a.id])),
    new Map(contacts.flatMap(c => c.email ? [[c.email.trim().toLowerCase(), c] as const] : [])),
    contacts,
  );
}

export async function POST(req: NextRequest) {
  const invalid = (message: string) => NextResponse.json({
    created: 0, skipped: 0, duplicates: 0, errors: [message], warnings: [],
  }, { status: 400 });
  let input: unknown;
  try { input = await req.json(); } catch { return invalid("Invalid contact CSV payload."); }
  if (!Array.isArray(input) || !input.length || input.length > 500 || input.some(row =>
    !row || typeof row !== "object" || Array.isArray(row) ||
    Object.values(row).some(value => typeof value !== "string" || value.length > 2000))) {
    return invalid("Upload 1 to 500 contact rows with valid text fields.");
  }
  const mismatch = detectHeaderMismatch("contacts", Object.keys(input[0]));
  if (mismatch) return invalid(mismatch);

  const preview = req.nextUrl.searchParams.get("preview") === "true";
  try {
    const result = await prisma.$transaction(async tx => {
      if (!preview) await tx.$queryRaw`SELECT 1::integer AS locked FROM pg_advisory_xact_lock(931024772::bigint)`;
      const plan = await prepare(tx, input);
      const contactRows = plan.flatMap(item => item.outcome === "create" ? [item.data] : []);
      const errors = plan.flatMap(item => item.outcome === "error" ? [item.message] : []);
      const warnings = plan.flatMap(item => item.outcome === "duplicate" ? [item.message] : []);
      if (preview) return { preview: true, ready: contactRows.length, created: 0, skipped: errors.length + warnings.length, duplicates: warnings.length, errors, warnings };
      const { count } = await tx.contact.createMany({ data: contactRows, skipDuplicates: true });
      const concurrent = contactRows.length - count;
      if (concurrent) warnings.push(`${concurrent} contact(s) already exist after a concurrent import.`);
      return { created: count, skipped: input.length - count, duplicates: input.length - count - errors.length, errors, warnings };
    }, { timeout: 15000 });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ created: 0, skipped: input.length, errors: ["Contact import could not be completed. Review and retry."], warnings: [] }, { status: 503 });
  }
}
