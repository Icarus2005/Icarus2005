import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { FUNDRAISING_ROUNDS, ROUND_KEYS } from "@/lib/fundraising/rules";
import { fmtDate } from "@/lib/format";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const roundHref = (roundKey: string, route?: string) =>
  `/fundraising?${new URLSearchParams({ roundKey, ...(route ? { route } : {}) })}`;

export default async function InvestorCommandCentre() {
  try {
    const [capital, followups, updates] = await Promise.all([
      prisma.fundraisingProspect.groupBy({
        by: ["roundKey"], where: { roundKey: { in: [...ROUND_KEYS] } },
        _count: true, _sum: { committedUsd: true, receivedUsd: true },
      }),
      prisma.task.findMany({
        where: {
          status: "OPEN", dueDate: { not: null },
          fundraisingProspect: { is: { status: "CONTACTED", roundKey: { in: [...ROUND_KEYS] } } },
        },
        orderBy: [{ dueDate: "asc" }, { id: "asc" }], take: 6,
        select: { id: true, title: true, dueDate: true, fundraisingProspect: { select: { id: true, roundKey: true } } },
      }),
      prisma.activity.findMany({
        where: {
          fundraisingProspect: { is: { roundKey: { in: [...ROUND_KEYS] } } },
          OR: [
            { idempotencyKey: { startsWith: "fundraising:REPLY:" } },
            { idempotencyKey: { startsWith: "fundraising:REJECT:" } },
            { idempotencyKey: { startsWith: "fundraising-history:" }, subject: { in: ["Verified inbound investor interest", "Verified investor rejection"] } },
          ],
        },
        orderBy: [{ date: "desc" }, { id: "asc" }], take: 6,
        select: { id: true, date: true, idempotencyKey: true, subject: true, fundraisingProspect: { select: { id: true, name: true, roundKey: true } } },
      }),
    ]);
    return <section className="mt-6 card p-4 md:p-5" aria-labelledby="investor-brief">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="investor-brief" className="font-semibold text-gray-900">Fundraising</h2>
        <Link href="/fundraising" className="text-sm text-brand-700 underline">Investor workspace</Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {ROUND_KEYS.map(key => {
          const round = FUNDRAISING_ROUNDS[key];
          const sums = capital.find(row => row.roundKey === key);
          return <article key={key} className="rounded-lg border p-3 text-sm">
            <Link className="font-medium text-brand-700 underline" href={roundHref(key)}>{round.label}</Link>
            <p>{usd.format(Number(sums?._sum.committedUsd ?? 0))} committed of {usd.format(round.targetUsd)}</p>
            <p className="text-gray-600">{usd.format(Number(sums?._sum.receivedUsd ?? 0))} received · {sums?._count ?? 0} investor routes</p>
          </article>;
        })}
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div>
          <h3 className="font-medium">Priority investor follow-ups</h3>
          {followups.length ? <ul className="divide-y">
            {followups.map(task => task.fundraisingProspect && <li key={task.id} className="py-2 text-sm">
              <Link className="text-brand-700 underline" href={roundHref(task.fundraisingProspect.roundKey, task.fundraisingProspect.id)}>{task.title}</Link>
              <p className="text-gray-600">{fmtDate(task.dueDate)} · Review the original email thread</p>
            </li>)}
          </ul> : <p className="text-sm text-gray-600">No scheduled investor follow-ups.</p>}
        </div>
        <div>
          <h3 className="font-medium">Investor responses and rejections</h3>
          {updates.length ? <ul className="divide-y">
            {updates.map(event => {
              const prospect = event.fundraisingProspect;
              if (!prospect) return null;
              const rejected = event.subject === "Verified investor rejection" || event.idempotencyKey?.startsWith("fundraising:REJECT:");
              return <li key={event.id} className="py-2 text-sm">
                <Link className="text-brand-700 underline" href={roundHref(prospect.roundKey, prospect.id)}>{prospect.name}</Link>
                <p className="text-gray-600">{rejected ? "Rejection" : "Response"} · {fmtDate(event.date)} · {rejected ? "Review the decision" : "Review and confirm the next action"}</p>
              </li>;
            })}
          </ul> : <p className="text-sm text-gray-600">No verified responses or rejections recorded.</p>}
        </div>
      </div>
    </section>;
  } catch {
    return <section className="mt-6 card p-4"><h2 className="font-semibold">Fundraising</h2>
      <p className="text-sm text-gray-600">Fundraising data is unavailable. <Link className="text-brand-700 underline" href="/fundraising">Open the investor workspace</Link></p>
    </section>;
  }
}
