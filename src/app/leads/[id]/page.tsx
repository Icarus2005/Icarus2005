import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { demoBriefGroups, parseDemoBrief } from "@/lib/placePulseDemoBrief";
import {
  LEAD_STATUSES, LEAD_STATUS_COLORS, LEAD_SOURCES, USE_CASES, marketLabels,
} from "@/lib/constants";
import { SALES_MOTIONS, parseProductList } from "@/lib/products";
import { fmtMoney, fmtDate, isOverdue } from "@/lib/format";
import { deriveNextInteraction } from "@/lib/nextInteraction";
import ProductBadge from "@/components/ProductBadge";
import Timeline from "@/components/Timeline";
import SalesCopilotPanel from "@/components/SalesCopilotPanel";
import ConvertLeadButton from "./ConvertLeadButton";

async function getLead(id: string) {
  return prisma.lead.findUnique({
    where: { id },
    include: {
      owner: { select: { id: true, name: true } },
      activities: { orderBy: { date: "desc" }, take: 20 },
      tasks: { orderBy: { dueDate: "asc" } },
    },
  });
}

export default async function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const lead = await getLead(id);
  if (!lead) notFound();
  const discovery = lead.placePulseDiscovery;
  const brief = discovery && typeof discovery === "object" && !Array.isArray(discovery)
    ? parseDemoBrief(discovery.demoBrief) : null;

  return (
    <div className="p-8">
      <div className="mb-6">
        <Link href="/leads" className="text-sm text-gray-500 hover:text-gray-700">← Leads</Link>
      </div>

      {/* Header */}
      <div className="flex items-start justify-between mb-8">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-gray-900">{lead.name}</h1>
            <span className={`badge ${LEAD_STATUS_COLORS[lead.status] ?? "bg-gray-100 text-gray-700"}`}>
              {LEAD_STATUSES[lead.status] ?? lead.status}
            </span>
            {lead.score != null && (
              <span className={`badge ${lead.score >= 70 ? "bg-green-100 text-green-700" : lead.score >= 40 ? "bg-yellow-100 text-yellow-700" : "bg-gray-100 text-gray-500"}`}>
                Score {lead.score}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 mt-1 flex-wrap text-sm text-gray-500">
            {lead.title && <span>{lead.title}</span>}
            {lead.company && (
              <>
                <span className="text-gray-300">·</span>
                <span className="font-medium text-gray-600">{lead.company}</span>
              </>
            )}
            <span className="text-gray-300">·</span>
            <span>{marketLabels(lead.markets)}</span>
            {lead.sector && (
              <>
                <span className="text-gray-300">·</span>
                <span>{lead.sector}</span>
              </>
            )}
          </div>
          <div className="flex gap-4 mt-2">
            {lead.email && (
              <a href={`mailto:${lead.email}`} className="text-sm text-gray-500 hover:text-brand-600">{lead.email}</a>
            )}
            {lead.phone && (
              <a href={`tel:${lead.phone}`} className="text-sm text-gray-500 hover:text-brand-600">{lead.phone}</a>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          <Link href={`/leads/${lead.id}/edit`} className="btn-secondary">Edit</Link>
          <ConvertLeadButton
            leadId={lead.id}
            convertedOpportunityId={lead.convertedOpportunityId}
            disqualified={lead.status === "DISQUALIFIED"}
          />
        </div>
      </div>

      {/* Attributes */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <div className="card p-4">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Primary Product</p>
          <div className="mt-1.5"><ProductBadge product={lead.primaryProduct} size="md" /></div>
          {parseProductList(lead.secondaryProducts).length > 0 && (
            <div className="flex gap-1 flex-wrap mt-2">
              <span className="text-[11px] text-gray-400 w-full">Also interested in:</span>
              {parseProductList(lead.secondaryProducts).map((k) => (
                <ProductBadge key={k} product={k} muted />
              ))}
            </div>
          )}
        </div>
        <div className="card p-4">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Est. Value / Motion</p>
          <p className="text-lg font-bold text-gray-800 mt-1">
            {lead.estimatedValue != null ? fmtMoney(lead.estimatedValue) : "—"}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            {lead.salesMotion ? (SALES_MOTIONS[lead.salesMotion] ?? lead.salesMotion) : "No motion set"}
            {(lead.sourceType || lead.source) &&
              ` · ${LEAD_SOURCES[lead.sourceType ?? lead.source ?? ""] ?? lead.sourceType ?? lead.source}`}
            {lead.sourceDetail ? ` (${lead.sourceDetail})` : ""}
          </p>
          {lead.useCase && (
            <p className="text-xs text-gray-400 mt-1">{USE_CASES[lead.useCase] ?? lead.useCase}</p>
          )}
        </div>
        <div className="card p-4">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Next Interaction</p>
          {(() => {
            const next = deriveNextInteraction(
              lead.tasks.filter((t) => t.status === "OPEN"),
              lead.nextAction,
              lead.nextActionDate
            );
            if (!next) return <p className="text-lg font-bold text-gray-300 mt-1">—</p>;
            const overdue = next.date && isOverdue(next.date) && lead.status !== "DISQUALIFIED";
            return (
              <>
                <p className={`text-sm font-medium mt-1 ${overdue ? "text-red-600" : "text-gray-800"}`}>
                  {next.label}
                </p>
                <p className="text-xs text-gray-400 mt-1">
                  {next.date ? `Due ${fmtDate(next.date)}` : "No due date"}
                  {next.source === "task" ? " · open task" : ""}
                </p>
              </>
            );
          })()}
        </div>
        <div className="card p-4">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Owner</p>
          <p className="text-lg font-bold text-gray-800 mt-1">{lead.owner?.name ?? "Unassigned"}</p>
          {lead.tags && <p className="text-xs text-gray-400 mt-1">Tags: {lead.tags}</p>}
        </div>
      </div>

      {lead.notes && (
        <div className="card p-5 mb-8">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Notes</p>
          <p className="text-sm text-gray-700 whitespace-pre-line">{lead.notes}</p>
        </div>
      )}

      {brief && (
        <section className="card p-5 mb-8" aria-labelledby="placepulse-demo-brief">
          <h2 id="placepulse-demo-brief" className="text-base font-semibold text-gray-900">Internal demonstration brief</h2>
          <p className="mt-2 text-sm text-gray-700">Language preference: {brief.language === "ar" ? "Arabic" : brief.language === "en" ? "English" : "Unspecified"}</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {Object.entries(demoBriefGroups).map(([key, label]) => {
              const lines = brief[key as keyof typeof demoBriefGroups];
              return lines.length > 0 && (
                <div key={key}>
                  <h3 className="text-sm font-semibold text-gray-900">{label}</h3>
                  <ul className="list-disc pl-5 text-sm text-gray-700">
                    {lines.map(line => <li key={line}>{line}</li>)}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="mb-8">
        <SalesCopilotPanel
          entityType="LEAD"
          entityId={lead.id}
          relatedIds={{ leadId: lead.id, accountId: lead.accountId, contactId: lead.primaryContactId }}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Tasks */}
        <div className="card p-6">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-sm font-semibold text-gray-700">Tasks</h2>
            <Link href={`/tasks/new?leadId=${lead.id}${lead.accountId ? `&accountId=${lead.accountId}` : ""}`} className="text-xs text-brand-600 hover:underline">+ Add Task</Link>
          </div>
          {lead.tasks.length === 0 && <p className="text-sm text-gray-400">No tasks.</p>}
          <div className="space-y-2">
            {lead.tasks.map((t) => (
              <div key={t.id} className="flex items-center justify-between py-1.5 border-b border-gray-50 last:border-0">
                <span className={`text-sm ${t.status === "DONE" ? "text-gray-400 line-through" : "text-gray-700"}`}>
                  {t.title}
                </span>
                {t.dueDate && (
                  <span className={`text-xs ${t.status !== "DONE" && isOverdue(t.dueDate) ? "text-red-600 font-semibold" : "text-gray-400"}`}>
                    {new Date(t.dueDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Activity */}
        <div className="card p-6">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-sm font-semibold text-gray-700">Activity</h2>
            <Link
              href={`/activities/new?leadId=${lead.id}${lead.accountId ? `&accountId=${lead.accountId}` : ""}${lead.primaryContactId ? `&contactId=${lead.primaryContactId}` : ""}`}
              className="text-xs text-brand-600 hover:underline"
            >
              + Log
            </Link>
          </div>
          <Timeline activities={lead.activities} />
        </div>
      </div>
    </div>
  );
}
