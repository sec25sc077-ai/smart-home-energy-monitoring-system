import { Bell, BellOff, Check, CheckCheck, Mail, MailX, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, DemoBadge, EmptyState, ErrorState, PageHeader, SectionCard, Spinner, Tabs } from "../../components/ui";
import { api, useDebouncedReload, useFetch, useLiveUpdates } from "../../hooks/useApi";
import { emailStatusLabel, fmtDateTime, severityTone, titleCase } from "../../lib/format";
import type { NotificationRow } from "../../lib/types";

interface NotificationsResponse {
  unread_count: number;
  total: number;
  notifications: NotificationRow[];
}

export default function NotificationsPage() {
  const [tab, setTab] = useState("all");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data, loading, error: loadError, reload } = useFetch<NotificationsResponse>("/resident/notifications", { limit: 200 });
  const debouncedReload = useDebouncedReload(reload, 1500);
  useLiveUpdates((event) => {
    if (event.type === "notification") debouncedReload();
  });

  const run = async (key: string, fn: () => Promise<{ message?: string }>, id?: number) => {
    setError(null);
    setFeedback(null);
    setActionBusy(key);
    if (id !== undefined) setBusyId(id);
    try {
      const res = await fn();
      setFeedback(res.message || "Done.");
      await reload(true);
    } catch (err) {
      setError((err as Error).message || "Action failed. Please try again.");
    } finally {
      setActionBusy(null);
      setBusyId(null);
    }
  };

  const items = data?.notifications || [];
  const shown = tab === "unread" ? items.filter((n) => !n.is_read) : items;
  const unread = data?.unread_count || 0;
  const readCount = items.filter((n) => n.is_read).length;

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Notification Centre"
        subtitle="Alerts for wastage, unusual consumption, high household use, budget overruns, sensor disconnection, missing readings and abnormal patterns — each with a suggested action."
        actions={
          <>
            {loading && <Spinner />}
            <Button variant="secondary" size="sm" icon={CheckCheck} loading={actionBusy === "read-all"} disabled={unread === 0} onClick={() => void run("read-all", () => api("/resident/notifications/read-all", { method: "POST" }))}>Mark all read</Button>
            <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => void reload(true)}>Refresh</Button>
          </>
        }
      />

      {feedback && <Alert tone="ok">{feedback}</Alert>}
      {error && <Alert tone="crit" title="Action failed">{error}</Alert>}

      <SectionCard>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            tabs={[
              { key: "all", label: "All", count: items.length },
              { key: "unread", label: "Unread", count: unread },
            ]}
            active={tab}
            onChange={setTab}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" icon={Trash2} loading={actionBusy === "clear-read"} disabled={readCount === 0} onClick={() => void run("clear-read", () => api("/resident/notifications", { method: "DELETE", params: { scope: "read" } }))}>
              Clear read ({readCount})
            </Button>
            <Button variant="ghost" size="sm" icon={BellOff} loading={actionBusy === "clear-all"} disabled={items.length === 0} onClick={() => { if (window.confirm("Clear ALL notifications, including unread alerts? This cannot be undone.")) void run("clear-all", () => api("/resident/notifications", { method: "DELETE", params: { scope: "all" } })); }}>
              Clear all
            </Button>
          </div>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-muted">
          Email delivery is shown per alert exactly as reported by the mail provider. “Email not configured” means no provider is set on the server — the alert still exists in-app.
        </p>
      </SectionCard>

      {loadError && !data ? (
        <ErrorState message={loadError.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="space-y-3">{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-24 w-full" />)}</div>
      ) : shown.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={tab === "unread" ? "No unread notifications" : "No notifications yet"}
          message={tab === "unread" ? "You are all caught up." : "Alerts will appear here when wastage, unusual consumption, budget or device problems are detected."}
        />
      ) : (
        <div className="space-y-2.5">
          {shown.map((n) => {
            const emailOk = n.email_status === "sent";
            return (
              <div key={n.id} className={`glass p-4 ${n.is_read ? "opacity-80" : "border-electric/25"}`}>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {!n.is_read && <span className="h-2 w-2 rounded-full bg-cyan shadow-cyan" aria-label="Unread" />}
                      <h3 className="text-sm font-semibold text-paper">{n.title}</h3>
                      <Badge tone={severityTone(n.severity)}>{titleCase(n.severity)}</Badge>
                      <Badge tone="muted">{titleCase(n.alert_type)}</Badge>
                      {n.room_name && <Badge tone="cyan">{n.room_name}</Badge>}
                      {n.is_demo && <DemoBadge />}
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-paper/90">{n.message}</p>
                    <p className="mt-2 rounded-lg border border-electric/20 bg-electric/[0.06] px-3 py-2 text-xs leading-relaxed text-ice"><span className="font-semibold">Suggested action:</span> {n.suggested_action}</p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
                      <span>{fmtDateTime(n.created_at)}</span>
                      <span className={`inline-flex items-center gap-1 ${emailOk ? "text-ok" : n.email_status === "failed" ? "text-crit" : "text-muted"}`}>
                        {emailOk ? <Mail size={12} /> : <MailX size={12} />} {emailStatusLabel(n.email_status)}
                      </span>
                      {n.email_status === "failed" && n.email_error && <span className="text-crit/80">({n.email_error})</span>}
                    </div>
                  </div>
                  {!n.is_read && (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={Check}
                      loading={busyId === n.id}
                      onClick={() => void run(`read-${n.id}`, () => api(`/resident/notifications/${n.id}/read`, { method: "POST" }), n.id)}
                      className="shrink-0 self-start"
                    >
                      Mark read
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
