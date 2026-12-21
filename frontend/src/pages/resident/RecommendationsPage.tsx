import { Check, CheckCircle2, ChevronDown, Lightbulb, RefreshCw, Sparkles, Wallet, X } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, DemoBadge, EmptyState, ErrorState, PageHeader, SectionCard, Spinner, Tabs } from "../../components/ui";
import { api, useFetch, useMutation } from "../../hooks/useApi";
import { fmtKwh, fmtMoney, relativeTime, titleCase } from "../../lib/format";
import type { RecommendationRow } from "../../lib/types";

interface RecommendationsResponse {
  total: number;
  active: number;
  estimated_monthly_saving_kwh: number;
  estimated_monthly_saving_cost: number;
  savings_note: string;
  recommendations: RecommendationRow[];
}

export default function RecommendationsPage() {
  const { data, loading, error, reload } = useFetch<RecommendationsResponse>("/resident/recommendations");
  const [tab, setTab] = useState("active");
  const [openId, setOpenId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const refreshMutation = useMutation(async () => {
    await api("/resident/recommendations/refresh", { method: "POST" });
    await reload(true);
    return true;
  });

  const statusMutation = useMutation(async ({ id, status }: { id: number; status: string }) => {
    await api(`/resident/recommendations/${id}`, { method: "PATCH", body: { status } });
    return status;
  });

  const items = data?.recommendations || [];
  const active = items.filter((r) => r.status === "active");
  const done = items.filter((r) => r.status === "applied");
  const dismissed = items.filter((r) => r.status === "dismissed");
  const shown = tab === "active" ? active : tab === "done" ? done : tab === "dismissed" ? dismissed : items;
  const currency = "INR";

  const changeStatus = async (id: number, status: string) => {
    setFeedback(null);
    const result = await statusMutation.run({ id, status });
    if (result) {
      setFeedback(`Recommendation marked as ${status === "applied" ? "done" : status}.`);
      await reload(true);
    }
  };

  const priorityTone = (p: string) => (p === "high" ? "crit" : p === "medium" ? "warn" : "info");

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Energy-Saving Recommendations"
        subtitle="Personalised suggestions generated from your actual consumption, occupancy and wastage data. Savings are estimates, not guaranteed results."
        actions={
          <Button variant="secondary" size="sm" icon={RefreshCw} loading={refreshMutation.busy} onClick={() => void refreshMutation.run().then((ok) => ok && setFeedback("Recommendations refreshed from your latest data."))}>
            Refresh recommendations
          </Button>
        }
      />

      {feedback && <Alert tone="ok">{feedback}</Alert>}
      {(statusMutation.error || refreshMutation.error) && <Alert tone="crit" title="Action failed">{statusMutation.error || refreshMutation.error}</Alert>}

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-3">{[...Array(3)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div><div className="skeleton h-48 w-full" /></div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="glass card-pad">
              <p className="text-[11px] font-semibold uppercase tracking-[0.13em] text-muted">Active recommendations</p>
              <p className="mt-1.5 font-display text-2xl font-semibold text-paper">{data.active} <span className="text-base font-normal text-muted">of {data.total}</span></p>
              <p className="mt-1 text-xs text-muted">Complete or dismiss tips to keep the list focused.</p>
            </div>
            <div className="glass card-pad">
              <p className="text-[11px] font-semibold uppercase tracking-[0.13em] text-muted">Estimated monthly saving — energy</p>
              <p className="mt-1.5 flex items-center gap-2 font-display text-2xl font-semibold text-ok"><Sparkles size={19} /> {fmtKwh(data.estimated_monthly_saving_kwh)}</p>
              <p className="mt-1 text-xs text-muted">Sum of active estimates, if every action is followed.</p>
            </div>
            <div className="glass card-pad">
              <p className="text-[11px] font-semibold uppercase tracking-[0.13em] text-muted">Estimated monthly saving — cost</p>
              <p className="mt-1.5 flex items-center gap-2 font-display text-2xl font-semibold text-ok"><Wallet size={19} /> {fmtMoney(data.estimated_monthly_saving_cost, currency)}</p>
              <p className="mt-1 text-xs text-muted">At your current tariff. Estimate only.</p>
            </div>
          </div>

          <Alert tone="info" title="About these estimates">{data.savings_note}</Alert>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Tabs
              tabs={[
                { key: "active", label: "Active", count: active.length },
                { key: "done", label: "Done", count: done.length },
                { key: "dismissed", label: "Dismissed", count: dismissed.length },
                { key: "all", label: "All", count: items.length },
              ]}
              active={tab}
              onChange={setTab}
            />
            {loading && <Spinner />}
          </div>

          {shown.length === 0 ? (
            <EmptyState
              icon={Lightbulb}
              title={tab === "active" ? "No active recommendations" : "Nothing here yet"}
              message={tab === "active" ? "Refresh recommendations after your household has logged more consumption." : "Items appear here after you complete or dismiss them."}
              action={tab === "active" ? <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void refreshMutation.run().then((ok) => { if (ok) void reload(true); })}>Generate recommendations</Button> : undefined}
            />
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {shown.map((rec) => (
                <SectionCard key={rec.id} className={rec.status === "dismissed" ? "opacity-70" : undefined}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${rec.priority === "high" ? "bg-crit/10 text-crit" : rec.priority === "medium" ? "bg-warn/10 text-warn" : "bg-electric/15 text-ice"}`}>
                        <Lightbulb size={19} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold leading-snug text-paper">{rec.title}</h3>
                          {rec.is_demo && <DemoBadge />}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <Badge tone={priorityTone(rec.priority)}>{titleCase(rec.priority)} priority</Badge>
                          <Badge tone="muted">{titleCase(rec.category)}</Badge>
                          {rec.room_name && <Badge tone="cyan">{rec.room_name}</Badge>}
                          <Badge tone={rec.status === "active" ? "info" : rec.status === "dismissed" ? "muted" : "ok"}>{titleCase(rec.status === "completed" ? "done" : rec.status)}</Badge>
                        </div>
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 text-sm leading-relaxed text-paper/90">{rec.description}</p>

                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    <div className="rounded-xl border border-ok/20 bg-ok/[0.06] px-3 py-2.5 text-xs">
                      <p className="text-[10px] uppercase tracking-wider text-muted">Estimated possible saving</p>
                      <p className="mt-1 font-mono text-sm font-semibold text-ok">{fmtKwh(rec.estimated_saving_kwh)} <span className="font-body font-normal text-muted">· {fmtMoney(rec.estimated_saving_cost, currency)} / month</span></p>
                    </div>
                    <div className="rounded-xl border border-ice/10 bg-void/40 px-3 py-2.5 text-xs text-muted">
                      <p className="text-[10px] uppercase tracking-wider">Generated</p>
                      <p className="mt-1 text-paper/90">{relativeTime(rec.generated_at)}</p>
                    </div>
                  </div>

                  <button type="button" onClick={() => setOpenId(openId === rec.id ? null : rec.id)} className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-ice hover:text-cyan" aria-expanded={openId === rec.id}>
                    <ChevronDown size={14} className={openId === rec.id ? "rotate-180 transition" : "transition"} /> Why this was suggested
                  </button>
                  {openId === rec.id && (
                    <p className="mt-2 rounded-xl border border-ice/10 bg-void/40 px-3.5 py-3 text-xs leading-relaxed text-muted">
                      <span className="font-semibold text-paper">Reason: </span>{rec.reason}
                    </p>
                  )}

                  {rec.status === "active" && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button size="sm" icon={Check} loading={statusMutation.busy} onClick={() => void changeStatus(rec.id, "applied")}>Mark as done</Button>
                      <Button size="sm" variant="ghost" icon={X} loading={statusMutation.busy} onClick={() => void changeStatus(rec.id, "dismissed")}>Dismiss</Button>
                    </div>
                  )}
                  {rec.status !== "active" && (
                    <div className="mt-4 flex items-center gap-2 text-xs text-muted">
                      <CheckCircle2 size={14} className={rec.status === "dismissed" ? "text-muted" : "text-ok"} />
                      {rec.status === "dismissed" ? "Dismissed by you" : "Marked as done by you"}
                      <button type="button" onClick={() => void changeStatus(rec.id, "active")} className="ml-1 font-medium text-ice hover:text-cyan">Reopen</button>
                    </div>
                  )}
                </SectionCard>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
