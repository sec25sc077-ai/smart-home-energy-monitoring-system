import { Building2, Edit3, Eye, Pause, Play, Plus, RefreshCw, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Badge, Button, DemoBadge, ErrorState, Field, Input, Modal, PageHeader, SectionCard, Spinner, StatCard, Toggle } from "../../components/ui";
import { api, ApiError, useFetch } from "../../hooks/useApi";
import { fmtDateTime, fmtKwh, fmtMoney, fmtPower, titleCase } from "../../lib/format";
import type { ForecastPayload, HouseholdRow } from "../../lib/types";

interface HouseholdDetailResponse {
  household: HouseholdRow;
  settings: Record<string, number | boolean | null>;
  rooms: { id: number; name: string; room_type: string; occupancy_status: string; is_active: boolean }[];
  residents: { id: number; full_name: string; email: string | null; mobile: string | null; is_active: boolean; wearable_id: string | null; current_room_name: string | null; account_email: string | null; account_active: boolean | null }[];
  forecast: ForecastPayload;
}

interface HouseholdForm {
  name: string;
  address: string;
  tariff_rate: string;
  monthly_budget: string;
  wastage_power_threshold_w: string;
  wastage_duration_seconds: string;
  occupancy_timeout_seconds: string;
  is_active: boolean;
  owner_name: string;
  owner_email: string;
}

const EMPTY_CREATE = { name: "", address: "", tariff_rate: "7.5", monthly_budget: "3000", owner_name: "", owner_email: "" };

export default function HostHouseholdsPage() {
  const { data, loading, error, reload } = useFetch<{ count: number; households: HouseholdRow[] }>("/host/households");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(EMPTY_CREATE);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [editId, setEditId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState<HouseholdForm | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [detailId, setDetailId] = useState<number | null>(null);
  const detail = useFetch<HouseholdDetailResponse>(detailId ? `/host/households/${detailId}` : null, undefined, [detailId]);

  const households = data?.households || [];

  const run = async (id: number, fn: () => Promise<{ message?: string }>, fallback: string) => {
    setFeedback(null);
    setActionError(null);
    setBusyId(id);
    try {
      const res = await fn();
      setFeedback(res.message || fallback);
      await reload(true);
      if (detailId) await detail.reload(true);
    } catch (err) {
      setActionError((err as ApiError).detail || "Action failed.");
    } finally {
      setBusyId(null);
    }
  };

  const toggleActive = (h: HouseholdRow) => {
    const next = !h.is_active;
    if (!next && !window.confirm(`Deactivate "${h.name}"? Its simulation is paused. You can reactivate it at any time.`)) return;
    void run(h.id, () => api(`/host/households/${h.id}`, { method: "PATCH", body: { is_active: next } }), next ? "Household reactivated." : "Household deactivated.");
  };

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    if (createForm.name.trim().length < 2 || createForm.address.trim().length < 3) {
      setCreateError("Household name and address are required.");
      return;
    }
    setCreateBusy(true);
    try {
      const body: Record<string, unknown> = {
        name: createForm.name.trim(),
        address: createForm.address.trim(),
        tariff_rate: Number(createForm.tariff_rate) || 7.5,
        monthly_budget: Number(createForm.monthly_budget) || 0,
      };
      if (createForm.owner_name.trim()) body.owner_name = createForm.owner_name.trim();
      if (createForm.owner_email.trim()) body.owner_email = createForm.owner_email.trim().toLowerCase();
      const res = await api<{ message: string }>("/host/households", { method: "POST", body });
      setCreateOpen(false);
      setCreateForm(EMPTY_CREATE);
      setFeedback(res.message);
      await reload(true);
    } catch (err) {
      setCreateError((err as ApiError).detail || "Could not create household.");
    } finally {
      setCreateBusy(false);
    }
  };

  const openEdit = (h: HouseholdRow) => {
    setEditError(null);
    setEditId(h.id);
    setEditForm({
      name: h.name,
      address: h.address,
      tariff_rate: String(h.tariff_rate),
      monthly_budget: String(h.monthly_budget),
      wastage_power_threshold_w: "80",
      wastage_duration_seconds: "45",
      occupancy_timeout_seconds: "180",
      is_active: h.is_active,
      owner_name: "",
      owner_email: "",
    });
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editForm || editId === null) return;
    setEditError(null);
    if (editForm.name.trim().length < 2 || editForm.address.trim().length < 3) {
      setEditError("Name and address are required.");
      return;
    }
    setEditBusy(true);
    try {
      const res = await api<{ message: string }>(`/host/households/${editId}`, {
        method: "PATCH",
        body: {
          name: editForm.name.trim(),
          address: editForm.address.trim(),
          tariff_rate: Number(editForm.tariff_rate),
          monthly_budget: Number(editForm.monthly_budget),
          wastage_power_threshold_w: Number(editForm.wastage_power_threshold_w),
          wastage_duration_seconds: Number(editForm.wastage_duration_seconds),
          occupancy_timeout_seconds: Number(editForm.occupancy_timeout_seconds),
          is_active: editForm.is_active,
        },
      });
      setEditId(null);
      setFeedback(res.message);
      await reload(true);
    } catch (err) {
      setEditError((err as ApiError).detail || "Could not update household.");
    } finally {
      setEditBusy(false);
    }
  };

  const totals = households.reduce((acc, h) => ({ residents: acc.residents + h.residents, rooms: acc.rooms + h.rooms, month: acc.month + h.month_kwh }), { residents: 0, rooms: 0, month: 0 });

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Registered Households"
        subtitle="View, create, edit, deactivate and inspect every household on the platform."
        actions={
          <>
            {loading && <Spinner />}
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reload(true)}>Refresh</Button>
            <Button size="sm" icon={Plus} onClick={() => { setCreateError(null); setCreateOpen(true); }}>New household</Button>
          </>
        }
      />

      {feedback && <Alert tone="ok">{feedback}</Alert>}
      {actionError && <Alert tone="crit" title="Action failed">{actionError}</Alert>}

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Households" value={households.length} icon={Building2} tone="info" hint={`${households.filter((h) => h.is_active).length} active`} />
        <StatCard label="Residents / rooms" value={`${totals.residents} / ${totals.rooms}`} icon={Users} tone="cyan" hint="Across all households" />
        <StatCard label="Energy this month" value={fmtKwh(totals.month)} icon={Building2} tone="warn" hint="All households combined" />
      </div>

      {error && !data ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !data ? (
        <div className="skeleton h-72 w-full" />
      ) : (
        <SectionCard title="All households" subtitle="Simulation status and connectivity are refreshed live.">
          <div className="table-wrap">
            <table className="table-base min-w-[1080px]">
              <thead>
                <tr><th>Household</th><th>Status</th><th className="text-right">Live power</th><th className="text-right">Today</th><th className="text-right">This month</th><th className="text-right">Budget</th><th className="text-right">Devices</th><th className="text-right">Issues</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {households.map((h) => (
                  <tr key={h.id}>
                    <td>
                      <p className="font-medium text-paper">{h.name}</p>
                      <p className="mt-0.5 max-w-[220px] truncate text-[11px] text-muted">{h.address}</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">{h.is_demo && <DemoBadge />}<span className="text-[10px] text-muted">#{h.id} · since {fmtDateTime(h.created_at).split(",")[0]}</span></div>
                    </td>
                    <td>
                      <div className="flex flex-col gap-1">
                        <Badge tone={h.is_active ? "ok" : "muted"}>{h.is_active ? "Active" : "Inactive"}</Badge>
                        <Badge tone={h.simulation_status === "running" ? "cyan" : "muted"} pulse={h.simulation_status === "running"}>{titleCase(h.simulation_status)}</Badge>
                      </div>
                    </td>
                    <td className="text-right font-mono text-xs text-cyan">{fmtPower(h.current_power_w)}</td>
                    <td className="text-right font-mono text-xs">{fmtKwh(h.today_kwh)}<span className="block text-[10px] text-muted">{fmtMoney(h.today_cost, h.currency)}</span></td>
                    <td className="text-right font-mono text-xs">{fmtKwh(h.month_kwh)}<span className="block text-[10px] text-muted">{fmtMoney(h.month_cost, h.currency)}</span></td>
                    <td className="text-right font-mono text-xs">{h.monthly_budget > 0 ? fmtMoney(h.monthly_budget, h.currency) : "—"}</td>
                    <td className="text-right font-mono text-xs"><span className={h.devices_online < h.devices_total ? "text-warn" : "text-ok"}>{h.devices_online}</span> / {h.devices_total}</td>
                    <td className="text-right text-xs"><span className={h.open_wastage > 0 ? "text-crit" : "text-muted"}>{h.open_wastage} wastage</span><span className="block text-[10px] text-muted">{h.unread_alerts} unread</span></td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        <Button variant="secondary" size="sm" icon={Eye} onClick={() => setDetailId(h.id)}>View</Button>
                        <Button variant="secondary" size="sm" icon={Edit3} onClick={() => openEdit(h)}>Edit</Button>
                        <Button variant={h.is_active ? "danger" : "secondary"} size="sm" icon={h.is_active ? Pause : Play} loading={busyId === h.id} onClick={() => toggleActive(h)}>{h.is_active ? "Deactivate" : "Activate"}</Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {households.length === 0 && <tr><td colSpan={9} className="py-8 text-center text-sm text-muted">No households yet. Create the first one.</td></tr>}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Create modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create household"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" form="create-household-form" loading={createBusy} icon={Plus}>Create household</Button>
          </>
        }
      >
        <form id="create-household-form" onSubmit={submitCreate} className="space-y-4">
          {createError && <Alert tone="crit" title="Could not create household">{createError}</Alert>}
          <Alert tone="info">A new household is provisioned automatically with 5 rooms (living, 2 bedrooms, kitchen, bathroom), ESP32 nodes, PZEM/PIR/BLE sensors and a demo baseline history.</Alert>
          <Field label="Household name" htmlFor="hh-name">
            <Input id="hh-name" placeholder="e.g. Sharma Residence" value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} />
          </Field>
          <Field label="Address or location" htmlFor="hh-address">
            <Input id="hh-address" placeholder="Street, city" value={createForm.address} onChange={(e) => setCreateForm({ ...createForm, address: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tariff rate (INR/kWh)" htmlFor="hh-tariff">
              <Input id="hh-tariff" type="number" step="0.01" min="0" value={createForm.tariff_rate} onChange={(e) => setCreateForm({ ...createForm, tariff_rate: e.target.value })} />
            </Field>
            <Field label="Monthly budget (INR)" htmlFor="hh-budget">
              <Input id="hh-budget" type="number" step="10" min="0" value={createForm.monthly_budget} onChange={(e) => setCreateForm({ ...createForm, monthly_budget: e.target.value })} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Primary resident name (optional)" htmlFor="hh-owner">
              <Input id="hh-owner" placeholder="e.g. Rohit Sharma" value={createForm.owner_name} onChange={(e) => setCreateForm({ ...createForm, owner_name: e.target.value })} />
            </Field>
            <Field label="Primary resident email (optional)" htmlFor="hh-owner-email">
              <Input id="hh-owner-email" type="email" placeholder="resident@example.com" value={createForm.owner_email} onChange={(e) => setCreateForm({ ...createForm, owner_email: e.target.value })} />
            </Field>
          </div>
          <p className="text-[11px] leading-relaxed text-muted">Resident profiles created here do not have sign-in accounts; they are monitored through BLE bands. A resident creates their own account from the public registration page.</p>
        </form>
      </Modal>

      {/* Edit modal */}
      <Modal
        open={editId !== null && editForm !== null}
        onClose={() => setEditId(null)}
        title="Edit household"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditId(null)}>Cancel</Button>
            <Button type="submit" form="edit-household-form" loading={editBusy}>Save changes</Button>
          </>
        }
      >
        {editForm && (
          <form id="edit-household-form" onSubmit={submitEdit} className="space-y-4">
            {editError && <Alert tone="crit" title="Could not update">{editError}</Alert>}
            <Field label="Household name" htmlFor="eh-name">
              <Input id="eh-name" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
            </Field>
            <Field label="Address or location" htmlFor="eh-address">
              <Input id="eh-address" value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Tariff rate (INR/kWh)" htmlFor="eh-tariff">
                <Input id="eh-tariff" type="number" step="0.01" min="0" value={editForm.tariff_rate} onChange={(e) => setEditForm({ ...editForm, tariff_rate: e.target.value })} />
              </Field>
              <Field label="Monthly budget (INR)" htmlFor="eh-budget">
                <Input id="eh-budget" type="number" step="10" min="0" value={editForm.monthly_budget} onChange={(e) => setEditForm({ ...editForm, monthly_budget: e.target.value })} />
              </Field>
              <Field label="Wastage power threshold (W)" htmlFor="eh-wthr">
                <Input id="eh-wthr" type="number" min="5" max="20000" value={editForm.wastage_power_threshold_w} onChange={(e) => setEditForm({ ...editForm, wastage_power_threshold_w: e.target.value })} />
              </Field>
              <Field label="Wastage duration (s)" htmlFor="eh-wdur">
                <Input id="eh-wdur" type="number" min="5" max="3600" value={editForm.wastage_duration_seconds} onChange={(e) => setEditForm({ ...editForm, wastage_duration_seconds: e.target.value })} />
              </Field>
              <Field label="Occupancy timeout (s)" htmlFor="eh-occ">
                <Input id="eh-occ" type="number" min="10" max="3600" value={editForm.occupancy_timeout_seconds} onChange={(e) => setEditForm({ ...editForm, occupancy_timeout_seconds: e.target.value })} />
              </Field>
            </div>
            <Toggle checked={editForm.is_active} onChange={(v) => setEditForm({ ...editForm, is_active: v })} label="Household active" description="Inactive households have their simulation paused and are excluded from host energy totals." />
          </form>
        )}
      </Modal>

      {/* Detail modal */}
      <Modal open={detailId !== null} onClose={() => setDetailId(null)} title={detail.data ? `${detail.data.household.name} — Household details` : "Household details"} wide>
        {detail.loading && !detail.data ? (
          <div className="space-y-3"><div className="skeleton h-20 w-full" /><div className="skeleton h-40 w-full" /></div>
        ) : detail.error && !detail.data ? (
          <ErrorState message={detail.error.detail} onRetry={() => void detail.reload()} />
        ) : detail.data ? (
          <div className="space-y-4 text-sm">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-ice/10 bg-void/40 p-3"><p className="text-[10px] uppercase tracking-wider text-muted">Live power</p><p className="mt-1 font-display text-xl font-semibold text-paper">{fmtPower(detail.data.household.current_power_w)}</p></div>
              <div className="rounded-xl border border-ice/10 bg-void/40 p-3"><p className="text-[10px] uppercase tracking-wider text-muted">Today</p><p className="mt-1 font-display text-xl font-semibold text-paper">{fmtKwh(detail.data.household.today_kwh)}</p></div>
              <div className="rounded-xl border border-ice/10 bg-void/40 p-3"><p className="text-[10px] uppercase tracking-wider text-muted">This month</p><p className="mt-1 font-display text-xl font-semibold text-paper">{fmtKwh(detail.data.household.month_kwh)}</p></div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Residents ({detail.data.residents.length})</p>
              <div className="space-y-1.5">
                {detail.data.residents.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ice/10 bg-void/40 px-3 py-2 text-xs">
                    <span><span className="font-semibold text-paper">{r.full_name}</span> <span className="text-muted">· {r.email || "no email"} · wearable <span className="font-mono text-ice">{r.wearable_id || "—"}</span></span></span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={r.current_room_name ? "cyan" : "muted"}>{r.current_room_name || "Not detected"}</Badge>
                      <Badge tone={r.is_active ? "ok" : "muted"}>{r.is_active ? "Active" : "Inactive"}</Badge>
                      <Badge tone="muted">{r.account_email ? "Has account" : "No account"}</Badge>
                    </span>
                  </div>
                ))}
                {detail.data.residents.length === 0 && <p className="text-xs text-muted">No residents in this household yet.</p>}
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Rooms ({detail.data.rooms.length})</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {detail.data.rooms.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2 rounded-lg border border-ice/10 bg-void/40 px-3 py-2 text-xs">
                    <span className="font-medium text-paper">{r.name} <span className="font-normal text-muted">({titleCase(r.room_type)})</span></span>
                    <span className="flex items-center gap-1.5"><Badge tone={r.occupancy_status === "occupied" ? "ok" : r.occupancy_status === "uncertain" ? "warn" : "muted"}>{titleCase(r.occupancy_status)}</Badge>{!r.is_active && <Badge tone="muted">Inactive</Badge>}</span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Settings in effect</p>
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                {Object.entries(detail.data.settings).map(([k, v]) => (
                  <div key={k} className="rounded-lg border border-ice/10 bg-void/40 px-3 py-2"><span className="block text-[10px] uppercase tracking-wider text-muted">{titleCase(k)}</span><span className="mt-0.5 block font-medium text-paper">{typeof v === "boolean" ? (v ? "Yes" : "No") : v ?? "—"}</span></div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-ice/10 bg-void/40 p-3 text-xs">
              <p className="font-semibold text-paper">Forecast</p>
              <p className="mt-1.5 text-muted">{detail.data.forecast.disclosure}</p>
              <div className="mt-2 flex flex-wrap gap-3">
                <span>Next day: <span className="font-mono text-paper">{detail.data.forecast.daily ? fmtKwh(detail.data.forecast.daily.predicted_kwh) : "—"}</span> ({detail.data.forecast.daily?.method === "xgboost" ? "XGBoost" : "mean baseline"})</span>
                <span>Next month: <span className="font-mono text-paper">{detail.data.forecast.monthly ? fmtKwh(detail.data.forecast.monthly.predicted_kwh) : "—"}</span></span>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
