import { Bell, BellRing, Check, Mail, MailX, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, DemoBadge, EmptyState, ErrorState, PageHeader, SectionCard, Select, Spinner, StatCard, Toggle } from "../../components/ui";
import { api, ApiError, useFetch } from "../../hooks/useApi";
import { emailStatusLabel, fmtDateTime, severityTone, titleCase } from "../../lib/format";
import type { HouseholdRow, NotificationRow } from "../../lib/types";

interface HostAlertsResponse {
  unread_count: number;
  count: number;
  alerts: NotificationRow[];
}

export default function HostAlertsPage() {
  const [householdId, setHouseholdId] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const { data, loading, error, reload } = useFetch<HostAlertsResponse>("/host/alerts", { household_id: householdId || undefined, unread_only: unreadOnly || undefined, limit: 300 }, [householdId, unreadOnly]);
  const { data: householdsData } = useFetch<{ households: HouseholdRow[] }>("/host/households");
  const households = householdsData?.households || [];

  const markRead = async (id: number) => {
    setFeedback(null); setActionError(null); setBusyId(id);
    try {
      const res = await api<{ message: string }>(`/host/alerts/${id}/read`, { method: "PATCH" });
      setFeedback(res.message);
      await reload(true);
    } catch (err) {
      setActionError((err as ApiError).detail || "Could not mark the alert as read.");
    } finally {
      setBusyId(null);
    }
  };

  const alerts = data?.alerts || [];
  const emailSent = alerts.filter((a) => a.email_status === "sent").length;
  const emailFailed = alerts.filter((a) => a.email_status === "failed").length;

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Alerts & Notifications"
        subtitle="Alert history across all households with the true delivery status of each email attempt. In-app alerts exist even when email delivery failed or is not configured."
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reload(true)} disabled={loading}>{loading ? <Spinner size={14} /> : "Refresh"}</Button>}
      />

      {feedback && <Alert tone="ok">{feedback}</Alert>}
      {actionError && <Alert tone="crit" title="Action failed">{actionError}</Alert>}

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-4">{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div><div className="skeleton h-72 w-full" /></div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Unread alerts" value={data.unread_count} icon={BellRing} tone={data.unread_count > 0 ? "warn" : "ok"} hint="Across every household" />
            <StatCard label="Alerts in view" value={alerts.length} icon={Bell} tone="info" hint="Filtered history" />
            <StatCard label="Emails sent" value={emailSent} icon={Mail} tone="ok" hint="Confirmed accepted by the email provider" />
            <StatCard label="Email failures / skipped" value={emailFailed} icon={MailX} tone={emailFailed > 0 ? "crit" : "muted"} hint={`${alerts.filter((a) => a.email_status === "not_configured" || a.email_status === "skipped").length} not sent (not configured / skipped)`} />
          </div>

          <SectionCard
            title="Alert history"
            subtitle="Newest first. Severity: low, medium, high, critical."
            actions={
              <div className="flex flex-wrap items-end gap-2">
                <Select value={householdId} onChange={(e) => setHouseholdId(e.target.value)} className="w-auto py-1.5 text-xs" aria-label="Filter by household">
                  <option value="">All households</option>
                  {households.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                </Select>
                <div className="w-[190px]">
                  <Toggle checked={unreadOnly} onChange={setUnreadOnly} label="Unread only" />
                </div>
              </div>
            }
          >
            {alerts.length === 0 ? (
              <EmptyState icon={Bell} title="No alerts match" message={unreadOnly ? "Every alert in this view has been read." : "No alerts have been generated for this selection yet."} />
            ) : (
              <div className="space-y-2.5">
                {alerts.map((a) => (
                  <div key={a.id} className={`rounded-xl border p-4 ${a.is_read ? "border-ice/10 bg-void/30" : "border-electric/25 bg-void/50"}`}>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {!a.is_read && <span className="h-2 w-2 rounded-full bg-cyan shadow-cyan" aria-label="Unread" />}
                          <h3 className="text-sm font-semibold text-paper">{a.title}</h3>
                          <Badge tone={severityTone(a.severity)}>{titleCase(a.severity)}</Badge>
                          <Badge tone="muted">{titleCase(a.alert_type)}</Badge>
                          {a.household_name && <Badge tone="info">{a.household_name}</Badge>}
                          {a.room_name && <Badge tone="cyan">{a.room_name}</Badge>}
                          {a.is_demo && <DemoBadge />}
                        </div>
                        <p className="mt-2 text-sm leading-relaxed text-paper/90">{a.message}</p>
                        <p className="mt-2 rounded-lg border border-electric/20 bg-electric/[0.06] px-3 py-2 text-xs leading-relaxed text-ice"><span className="font-semibold">Suggested action:</span> {a.suggested_action}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
                          <span>{fmtDateTime(a.created_at)}</span>
                          <span className={`inline-flex items-center gap-1 ${a.email_status === "sent" ? "text-ok" : a.email_status === "failed" ? "text-crit" : ""}`}>
                            {a.email_status === "sent" ? <Mail size={12} /> : <MailX size={12} />} {emailStatusLabel(a.email_status)}
                          </span>
                          {a.email_status === "failed" && a.email_error && <span className="text-crit/80">({a.email_error})</span>}
                        </div>
                      </div>
                      {!a.is_read && (
                        <Button variant="secondary" size="sm" icon={Check} loading={busyId === a.id} onClick={() => void markRead(a.id)} className="shrink-0 self-start">Mark read</Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}
