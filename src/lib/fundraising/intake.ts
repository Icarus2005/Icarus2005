import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isValidEmail } from "@/lib/email/sendApprovedEmail";
import { fundraisingRound, parseDrafts, requiredText, type RoundKey } from "./rules";
import { FundraisingError } from "./service";

const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
type IntakeRow = { firm: string; country: string; email: string; source: string; subject: string; body: string; condition: string };

export function parseIntake(input: unknown, round: RoundKey): IntakeRow[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 5) throw new FundraisingError("Provide one to five investor email routes.");
  const rows = input.map(raw => {
    const row = {
      firm: requiredText(raw?.firm, "Firm", 200),
      country: requiredText(raw?.country, "Country code", 2).toUpperCase(),
      email: requiredText(raw?.email, "Published recipient email", 320).toLowerCase(),
      source: requiredText(raw?.source, "Published recipient source URL", 500),
      subject: requiredText(raw?.subject, "Subject", 500),
      body: requiredText(raw?.body, "Body"),
      condition: requiredText(raw?.condition, "Review condition", 2000),
    };
    if (!/^[A-Z]{2}$/.test(row.country) || !isValidEmail(row.email)) throw new FundraisingError("Invalid country code or recipient email.");
    let url: URL;
    try { url = new URL(row.source); } catch { throw new FundraisingError("Provide an HTTPS source URL."); }
    if (url.protocol !== "https:" || url.username || url.password) throw new FundraisingError("Provide an HTTPS source URL without credentials.");
    if (!row.body.includes(fundraisingRound(round).briefingUrl)) throw new FundraisingError("Each email must contain the selected venture briefing link.");
    return row;
  });
  if (new Set(rows.map(r=>r.firm.toLowerCase())).size !== rows.length || new Set(rows.map(r=>r.email)).size !== rows.length) throw new FundraisingError("Duplicate firm or recipient in intake.");
  return rows;
}

async function inspect(tx: Prisma.TransactionClient, rows: IntakeRow[], round: RoundKey) {
  const results = [];
  for (const row of rows) {
    const firm = { equals: row.firm, mode: "insensitive" as const };
    const email = { equals: row.email, mode: "insensitive" as const };
    const sourceKey = "intake-" + hash(row.firm.toLowerCase()).slice(0, 32);
    const [accounts, contacts, routes] = await Promise.all([
      tx.account.findMany({where:{name:firm},select:{id:true,name:true,updatedAt:true}}),
      tx.contact.findMany({where:{email},select:{id:true,email:true,accountId:true,updatedAt:true}}),
      tx.fundraisingProspect.findMany({where:{OR:[{name:firm},{sourceKey},{contact:{is:{OR:[{email},{account:{name:firm}}]}}}]},include:{contact:true,_count:{select:{dispatches:true,activities:true,tasks:true}}}}),
    ]);
    const own = routes.filter(p=>p.roundKey===round);
    const target = own[0];
    const account = accounts[0];
    const contact = contacts[0];
    let block = "";
    if (accounts.length>1 || contacts.length>1 || own.length>1) block="Ambiguous existing CRM records; resolve manually.";
    else if (contact && contact.accountId!==account?.id) block="Existing email belongs to another account.";
    else if (routes.some(p=>p.firstSentAt || p.lastReplyAt || p._count.dispatches || p._count.activities || p._count.tasks || !["NOT_STARTED","NEEDS_QUALIFICATION"].includes(p.status) || p.priority==="Hold" || /submitted|contacted|sent|replied/i.test(p.sourceStatus.replace(/not started|not contacted|not sent/gi,"")))) block="Existing correspondence, stopped route or follow-up history. Review manually.";
    else if (own.some(p=>p.contactId && p.contactId!==contact?.id)) block="Existing recipient differs; preserve existing link.";
    else if (routes.some(p=>p.roundKey!==round)) block="Firm already exists in the other venture; resolve allocation manually.";
    const snapshot = {accounts,contacts,routes:routes.map(p=>({id:p.id,updatedAt:p.updatedAt,roundKey:p.roundKey,status:p.status,contactId:p.contactId,counts:p._count}))};
    results.push({row,sourceKey,accountId:account?.id,contactId:contact?.id,targetId:target?.id,operation:block?"BLOCKED":target?"PREPARE_EXISTING":"CREATE",block,snapshot});
  }
  return results;
}

export async function stageInvestorIntake(input: unknown, round: RoundKey, token?: unknown) {
  const rows = parseIntake(input,round);
  return prisma.$transaction(async tx=>{
    // Serialize commits and existing batch claims. No provider calls occur here.
    if (token !== undefined) await tx.$queryRaw`SELECT 1::integer AS locked FROM pg_advisory_xact_lock(931024771::bigint)`;
    const plan = await inspect(tx,rows,round);
    const signature = hash({round,plan});
    const preview = plan.map(({row,operation,block,targetId,contactId})=>({row,operation,block,targetId,contactId}));
    if (token===undefined) return {rows:preview,token:signature};
    if (token!==signature) throw new FundraisingError("CRM or intake changed since preview. Refresh and review again.",409);
    if (plan.some(p=>p.block)) throw new FundraisingError("Remove blocked rows and review again.",409);
    for (const item of plan) {
      const {row} = item;
      const accountId = item.accountId ?? (await tx.account.create({data:{name:row.firm,country:row.country,industry:"Venture capital",description:"Investor account; published contact route reviewed in fundraising intake."}})).id;
      const contactId = item.contactId ?? (await tx.contact.create({data:{accountId,firstName:"Investment",lastName:"Team",email:row.email,title:"Published firm inbox (not a named person)",sourceType:"WEBSITE",sourceDetail:row.source}})).id;
      const draft = {id:"intake-"+hash({subject:row.subject,body:row.body}).slice(0,32),subject:row.subject,body:row.body,channel:"Email",condition:row.condition};
      const evidence = "Reviewed published recipient route: "+row.source;
      if (item.targetId) {
        const previous = await tx.fundraisingProspect.findUniqueOrThrow({where:{id:item.targetId}});
        const old = parseDrafts(previous.drafts).filter(d=>d.id!==draft.id);
        if (old.length>=20) throw new FundraisingError("Existing draft limit reached; review manually.");
        await tx.fundraisingProspect.update({where:{id:item.targetId},data:{contactId,status:"NOT_STARTED",priority:"Now",drafts:[draft,...old],nextAction:"Review correspondence and approve initial email",evidence:[previous.evidence,evidence].filter(Boolean).join("\n")}});
      } else {
        await tx.fundraisingProspect.create({data:{roundKey:round,sourceKey:item.sourceKey,name:row.firm,routeType:"Direct fund",priority:"Now",status:"NOT_STARTED",sourceStatus:"Not started",nextAction:"Review correspondence and approve initial email",notes:"Prepared from reviewed investor intake. No correspondence inferred.",source:row.source,evidence,drafts:[draft],contactId}});
      }
    }
    return {rows:preview,token:signature,count:plan.length};
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
