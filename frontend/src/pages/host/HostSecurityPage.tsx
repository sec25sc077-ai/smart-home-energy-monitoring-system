import { Activity, Filter, KeyRound, Lock, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Badge, Button, EmptyState, ErrorState, Field, Input, PageHeader, SectionCard, Select, Spinner, StatCard, Tabs } from "../../components/ui";
import { useFetch } from "../../hooks/useApi";
import { fmtDateTime, relativeTime, titleCase } from "../../lib/format";

interface SecurityResponse {
  active_sessions: number;
  failed_logins_24h: number;
  locked_accounts: number;
  otp_delivery_24h: Record<string, number>;
  sessions: { id: number; user_email: string | null; role: string | null; ip: string | null; user_agent: string | null; created_at: string; expires_at: string; revoked_at: string | null; active: boolean }[];
  host_accounts: string[];
}

interface AuditResponse {
  count: number;
  logs: { id: number; actor_email: string | null; actor_user_id: number | null; actor_role: string | null; action: string; entity: string; entity_id: number | null; detail: string | null; ip: string | null; created_at: string }[];
}

const ENTITIES = ["", "user", "household", "resident", "room", "device", "sensor", "wastage_event", "system", "ml", "host", "household", "recommendation", "notification"];

export default function HostSecurityPage() {
  const [tab, setTab] = useState("audit");
  const [actionFilter, setActionFilter] = useState("");
  const [actionInput, setActionInput] = useState("");
  const [entityFilter, setEntityFilter] = useState("");
  const [limit, setLimit] = useState("200");

  const security = useFetch<SecurityResponse>("/host/security");
  const audit = useFetch<AuditResponse>("/host/audit-logs", { action: actionFilter || undefined, entity: entityFilter || undefined, limit: Number(limit) || 200 }, [actionFilter, entityFilter, limit]);

  const applyFilters = (event: FormEvent) => {
    event.preventDefault();
    setActionFilter(actionInput.trim());
  };

  const refresh = async () => { await Promise.all([security.reload(true), audit.reload(true)]); };
  const otp = security.data?.otp_delivery_24h || {};
  const otpTotal = Object.values(otp).reduce((a, b) => a + b, 0);

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Security & Audit Logs"
        subtitle="Owner-only view of active sessions, lockouts, OTP delivery outcomes and every audited action on the platform."
        actions={<Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void refresh()} disabled={security.loading || audit.loading}>{security.loading || audit.loading ? <Spinner size={14} /> : "Refresh"}</Button>}
      />

      {security.error && !security.data ? (
        <ErrorState message={security.error.detail} onRetry={() => void security.reload()} />
      ) : !security.data ? (
        <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-4">{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div><div className="skeleton h-64 w-full" /></div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Active sessions" value={security.data.active_sessions} icon={Users} tone="ok" hint="Unrevoked, unexpired refresh sessions" />
            <StatCard label="Failed logins (24 h)" value={security.data.failed_logins_24h} icon={Lock} tone={security.data.failed_logins_24h > 0 ? "warn" : "ok"} hint="Wrong passwords and unknown emails" />
            <StatCard label="Locked accounts now" value={security.data.locked_accounts} icon={Lock} tone={security.data.locked_accounts > 0 ? "warn" : "ok"} hint="Temporary lockout after repeated failures" />
            <StatCard label="OTP delivery (24 h)" value={otpTotal} icon={KeyRound} tone="cyan" hint={`Sent ${otp.sent || 0} · dev-logged ${otp.dev_logged || 0} · failed ${otp.failed || 0}`} />
          </div>

          <Tabs
            tabs={[
              { key: "audit", label: "Audit log", count: audit.data?.count },
              { key: "sessions", label: "Sessions", count: security.data.sessions.length },
              { key: "hosts", label: "Host accounts", count: security.data.host_accounts.length },
            ]}
            active={tab}
            onChange={setTab}
          />

          {tab === "audit" && (
            <SectionCard
              title="Audit log"
              subtitle="Newest first. Host actions, resident actions, failed logins, OTP events and report exports are all recorded."
              actions={
                <form onSubmit={applyFilters} className="flex flex-wrap items-end gap-2">
                  <div className="w-[150px]"><Field label="Action contains" htmlFor="audit-action"><Input id="audit-action" placeholder="e.g. household" value={actionInput} onChange={(e) => setActionInput(e.target.value)} className="py-1.5 text-xs" /></Field></div>
                  <div className="w-[150px]"><Field label="Entity" htmlFor="audit-entity"><Select id="audit-entity" value={entityFilter} onChange={(e) => setEntityFilter(e.target.value)} className="py-1.5 text-xs">{Array.from(new Set(ENTITIES)).map((en) => <option key={en} value={en}>{en ? titleCase(en) : "All entities"}</option>)}</Select></Field></div>
                  <div className="w-[100px]"><Field label="Limit" htmlFor="audit-limit"><Select id="audit-limit" value={limit} onChange={(e) => setLimit(e.target.value)} className="py-1.5 text-xs">{[100, 200, 500, 1000].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field></div>
                  <Button type="submit" variant="secondary" size="sm" icon={Filter}>Apply</Button>
                  {(actionFilter || entityFilter) && <Button type="button" variant="ghost" size="sm" onClick={() => { setActionInput(""); setActionFilter(""); setEntityFilter(""); }}>Clear</Button>}
                </form>
              }
            >
              {audit.error && !audit.data ? (
                <Alert tone="crit" title="Could not load the audit log">{audit.error.detail}</Alert>
              ) : !audit.data ? (
                <div className="skeleton h-64 w-full" />
              ) : audit.data.logs.length === 0 ? (
                <EmptyState icon={ShieldCheck} title="No audit entries match" message="Clear the filters or perform an action in the console." />
              ) : (
                <div className="table-wrap">
                  <table className="table-base min-w-[1040px]">
                    <thead><tr><th>Time</th><th>Actor</th><th>Role</th><th>Action</th><th>Entity</th><th>Detail</th><th>IP</th></tr></thead>
                    <tbody>
                      {audit.data.logs.map((log) => (
                        <tr key={log.id}>
                          <td className="whitespace-nowrap text-xs text-muted" title={log.created_at}>{fmtDateTime(log.created_at)}<span className="block text-[10px]">{relativeTime(log.created_at)}</span></td>
                          <td className="text-xs text-paper">{log.actor_email || "—"}</td>
                          <td><Badge tone={log.actor_role === "host" ? "cyan" : log.actor_role === "resident" ? "info" : "muted"}>{log.actor_role ? titleCase(log.actor_role) : "System"}</Badge></td>
                          <td className="font-mono text-[11px] text-ice">{log.action}</td>
                          <td className="text-xs">{titleCase(log.entity)}{log.entity_id !== null ? ` #${log.entity_id}` : ""}</td>
                          <td className="max-w-[280px] break-words text-xs text-muted">{log.detail || "—"}</td>
                          <td className="font-mono text-[10px] text-muted">{log.ip || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>
          )}

          {tab === "sessions" && (
            <SectionCard title="Refresh sessions" subtitle="Latest 100 sessions. Refresh tokens are stored hashed; the raw token is never visible here. Revoked or expired sessions cannot refresh.">
              <div className="table-wrap">
                <table className="table-base min-w-[980px]">
                  <thead><tr><th>User</th><th>Role</th><th>IP</th><th>Client</th><th>Created</th><th>Expires</th><th>Status</th></tr></thead>
                  <tbody>
                    {security.data.sessions.map((s) => (
                      <tr key={s.id}>
                        <td className="text-xs text-paper">{s.user_email || "—"}</td>
                        <td><Badge tone={s.role === "host" ? "cyan" : "info"}>{s.role ? titleCase(s.role) : "—"}</Badge></td>
                        <td className="font-mono text-[11px] text-muted">{s.ip || "—"}</td>
                        <td className="max-w-[260px] truncate text-[11px] text-muted" title={s.user_agent || ""}>{s.user_agent || "—"}</td>
                        <td className="whitespace-nowrap text-xs text-muted">{fmtDateTime(s.created_at)}</td>
                        <td className="whitespace-nowrap text-xs text-muted">{fmtDateTime(s.expires_at)}</td>
                        <td><Badge tone={s.active ? "ok" : s.revoked_at ? "muted" : "warn"}>{s.active ? "Active" : s.revoked_at ? "Revoked" : "Expired"}</Badge></td>
                      </tr>
                    ))}
                    {security.data.sessions.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-sm text-muted">No sessions recorded yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          )}

          {tab === "hosts" && (
            <SectionCard title="Host accounts" subtitle="Host access is provisioned only from server environment variables (HOST_EMAIL and HOST_PASSWORD). There is no public host registration, and host roles cannot be granted from any API.">
              <div className="space-y-2.5">
                {security.data.host_accounts.map((email) => (
                  <div key={email} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan/25 bg-cyan/[0.05] px-4 py-3">
                    <span className="inline-flex items-center gap-2 text-sm font-medium text-paper"><ShieldCheck size={16} className="text-cyan" /> {email}</span>
                    <Badge tone="cyan">Host owner</Badge>
                  </div>
                ))}
                {security.data.host_accounts.length === 0 && <p className="text-sm text-muted">No host account is bootstrapped. Set HOST_EMAIL and HOST_PASSWORD on the backend and restart it.</p>}
              </div>
              <div className="mt-4 rounded-xl border border-ice/10 bg-void/40 p-4 text-xs leading-relaxed text-muted">
                <p className="mb-2 inline-flex items-center gap-1.5 font-semibold text-paper"><Activity size={14} className="text-cyan" /> How host access is protected</p>
                <ul className="list-inside list-disc space-y-1.5">
                  <li>Host login lives on a separate route and requires email, password and an email OTP; a password alone never creates a session.</li>
                  <li>Every <span className="font-mono text-ice">/host/*</span> and <span className="font-mono text-ice">/simulation/*</span> endpoint checks the host role on the server for each request.</li>
                  <li>Resident access tokens receive HTTP 403 on host APIs, regardless of what the browser shows.</li>
                  <li>Host accounts cannot be edited, suspended or re-roled through user-management endpoints.</li>
                  <li>All host actions, report exports and security events are written to the audit log shown here.</li>
                </ul>
              </div>
            </SectionCard>
          )}
        </>
      )}
    </div>
  );
}
