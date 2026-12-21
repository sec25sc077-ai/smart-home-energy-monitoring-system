import { BatteryCharging, Edit3, Lock, Pause, Play, Plus, RefreshCw, Unlock, UserCheck, UserRound, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Badge, Button, ErrorState, Field, Input, Modal, PageHeader, SectionCard, Select, Spinner, StatCard, Tabs } from "../../components/ui";
import { api, ApiError, useFetch } from "../../hooks/useApi";
import { fmtDateTime, relativeTime } from "../../lib/format";

interface HostResidentRow {
  id: number;
  household_id: number;
  household_name: string | null;
  user_id: number | null;
  account_active: boolean | null;
  account_email: string | null;
  account_locked: boolean;
  full_name: string;
  email: string | null;
  mobile: string | null;
  is_active: boolean;
  wearable_id: string | null;
  wearable_status: string;
  wearable_battery_pct: number | null;
  last_detected_at: string | null;
  current_room_id: number | null;
  current_room_name: string | null;
  rssi: number | null;
  created_at: string;
}

interface HostUserRow {
  id: number;
  email: string;
  full_name: string;
  mobile: string;
  role: string;
  household_id: number | null;
  household_name: string | null;
  resident_id: number | null;
  wearable_id: string | null;
  is_active: boolean;
  email_verified: boolean;
  locked: boolean;
  locked_until: string | null;
  last_login_at: string | null;
  created_at: string;
}

interface HouseholdOption { id: number; name: string; is_active: boolean }

export default function HostResidentsPage() {
  const [tab, setTab] = useState("residents");
  const residents = useFetch<{ count: number; residents: HostResidentRow[] }>("/host/residents");
  const users = useFetch<{ count: number; users: HostUserRow[] }>("/host/users");
  const households = useFetch<{ households: HouseholdOption[] }>("/host/households");

  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ household_id: "", full_name: "", email: "", mobile: "", wearable_id: "" });
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [editId, setEditId] = useState<number | null>(null);
  const [editForm, setEditForm] = useState({ household_id: "", full_name: "", email: "", mobile: "", wearable_id: "", is_active: true });
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const householdList = households.data?.households || [];
  const residentList = residents.data?.residents || [];
  const userList = users.data?.users || [];

  const reloadAll = async () => {
    await Promise.all([residents.reload(true), users.reload(true), households.reload(true)]);
  };

  const run = async (key: string, fn: () => Promise<{ message?: string }>, fallback: string) => {
    setFeedback(null);
    setActionError(null);
    setBusyId(key);
    try {
      const res = await fn();
      setFeedback(res.message || fallback);
      await reloadAll();
    } catch (err) {
      setActionError((err as ApiError).detail || "Action failed.");
    } finally {
      setBusyId(null);
    }
  };

  const openCreate = () => {
    setCreateError(null);
    setCreateForm({ household_id: householdList[0] ? String(householdList[0].id) : "", full_name: "", email: "", mobile: "", wearable_id: "" });
    setCreateOpen(true);
  };

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    if (!createForm.household_id) { setCreateError("Select a household."); return; }
    if (createForm.full_name.trim().length < 2) { setCreateError("Enter the resident's full name."); return; }
    setCreateBusy(true);
    try {
      const body: Record<string, unknown> = { household_id: Number(createForm.household_id), full_name: createForm.full_name.trim() };
      if (createForm.email.trim()) body.email = createForm.email.trim().toLowerCase();
      if (createForm.mobile.trim()) body.mobile = createForm.mobile.trim();
      if (createForm.wearable_id.trim()) body.wearable_id = createForm.wearable_id.trim().toUpperCase();
      const res = await api<{ message: string; wearable_id: string }>("/host/residents", { method: "POST", body });
      setCreateOpen(false);
      setFeedback(`${res.message} Wearable: ${res.wearable_id}`);
      await reloadAll();
    } catch (err) {
      setCreateError((err as ApiError).detail || "Could not create resident profile.");
    } finally {
      setCreateBusy(false);
    }
  };

  const openEdit = (r: HostResidentRow) => {
    setEditError(null);
    setEditId(r.id);
    setEditForm({ household_id: String(r.household_id), full_name: r.full_name, email: r.email || "", mobile: r.mobile || "", wearable_id: r.wearable_id || "", is_active: r.is_active });
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (editId === null) return;
    setEditError(null);
    setEditBusy(true);
    try {
      const body: Record<string, unknown> = { full_name: editForm.full_name.trim(), is_active: editForm.is_active };
      if (editForm.household_id) body.household_id = Number(editForm.household_id);
      if (editForm.email.trim()) body.email = editForm.email.trim().toLowerCase();
      if (editForm.mobile.trim()) body.mobile = editForm.mobile.trim();
      if (editForm.wearable_id.trim()) body.wearable_id = editForm.wearable_id.trim().toUpperCase();
      const res = await api<{ message: string }>(`/host/residents/${editId}`, { method: "PATCH", body });
      setEditId(null);
      setFeedback(res.message);
      await reloadAll();
    } catch (err) {
      setEditError((err as ApiError).detail || "Could not update resident.");
    } finally {
      setEditBusy(false);
    }
  };

  const toggleResident = (r: HostResidentRow) => {
    const next = !r.is_active;
    if (!next && !window.confirm(`Deactivate resident "${r.full_name}"? Their wearable is marked inactive and they cannot be attributed energy.`)) return;
    void run(`res-${r.id}`, () => api(`/host/residents/${r.id}`, { method: "PATCH", body: { is_active: next } }), next ? "Resident activated." : "Resident deactivated.");
  };

  const toggleUser = (u: HostUserRow) => {
    const next = !u.is_active;
    if (!next && !window.confirm(`Suspend account ${u.email}? All of this user's sessions are revoked immediately.`)) return;
    void run(`user-${u.id}`, () => api(`/host/users/${u.id}`, { method: "PATCH", body: { is_active: next } }), next ? "Account reactivated." : "Account suspended and sessions revoked.");
  };

  const unlockUser = (u: HostUserRow) => {
    void run(`user-${u.id}`, () => api(`/host/users/${u.id}`, { method: "PATCH", body: { unlock: true } }), "Account unlocked.");
  };

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Registered Residents & Accounts"
        subtitle="Add, edit, suspend or deactivate resident profiles; assign households and BLE wearable IDs; suspend, reactivate or unlock resident sign-in accounts. Host accounts cannot be modified here."
        actions={
          <>
            {(residents.loading || users.loading) && <Spinner />}
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reloadAll()}>Refresh</Button>
            <Button size="sm" icon={Plus} onClick={openCreate} disabled={householdList.length === 0}>Add resident profile</Button>
          </>
        }
      />

      {feedback && <Alert tone="ok">{feedback}</Alert>}
      {actionError && <Alert tone="crit" title="Action failed">{actionError}</Alert>}

      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard label="Resident profiles" value={residentList.length} icon={Users} tone="info" hint={`${residentList.filter((r) => r.is_active).length} active`} />
        <StatCard label="With sign-in account" value={residentList.filter((r) => r.user_id !== null).length} icon={UserCheck} tone="cyan" hint="Linked user accounts" />
        <StatCard label="User accounts" value={userList.length} icon={UserRound} tone="info" hint={`${userList.filter((u) => u.role === "host").length} host · ${userList.filter((u) => u.role === "resident").length} resident`} />
        <StatCard label="Locked accounts" value={userList.filter((u) => u.locked).length} icon={Lock} tone={userList.some((u) => u.locked) ? "warn" : "ok"} hint="Temporarily locked after failed logins" />
      </div>

      <Tabs
        tabs={[
          { key: "residents", label: "Resident profiles", count: residentList.length },
          { key: "users", label: "User accounts", count: userList.length },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "residents" ? (
        residents.error && !residents.data ? (
          <ErrorState message={residents.error.detail} onRetry={() => void residents.reload()} />
        ) : !residents.data ? (
          <div className="skeleton h-72 w-full" />
        ) : (
          <SectionCard title="Resident profiles" subtitle="Profiles are monitored through their BLE wearable band. A profile may exist with or without a sign-in account.">
            <div className="table-wrap">
              <table className="table-base min-w-[1100px]">
                <thead><tr><th>Resident</th><th>Household</th><th>Contact</th><th>BLE wearable</th><th>Current room (BLE)</th><th>Account</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {residentList.map((r) => (
                    <tr key={r.id}>
                      <td><p className="font-medium text-paper">{r.full_name}</p><p className="text-[11px] text-muted">#{r.id} · joined {fmtDateTime(r.created_at).split(",")[0]}</p></td>
                      <td className="text-xs">{r.household_name || `#${r.household_id}`}</td>
                      <td className="text-xs text-muted"><span className="block">{r.email || "—"}</span><span>{r.mobile || ""}</span></td>
                      <td className="text-xs">
                        <span className="inline-flex items-center gap-1.5 font-mono text-ice"><BatteryCharging size={12} /> {r.wearable_id || "unassigned"}</span>
                        <span className="mt-1 block"><Badge tone={r.wearable_status === "active" ? "ok" : "muted"}>{r.wearable_status}</Badge></span>
                        {r.last_detected_at && <span className="mt-1 block text-[10px] text-muted">seen {relativeTime(r.last_detected_at)}</span>}
                      </td>
                      <td className="text-xs">{r.current_room_name ? <span className="text-paper">{r.current_room_name}</span> : <span className="text-muted">Not detected</span>}{r.rssi !== null && <span className="block font-mono text-[10px] text-muted">{r.rssi} dBm</span>}</td>
                      <td className="text-xs">
                        {r.account_email ? <><span className="block text-paper">{r.account_email}</span>{r.account_locked ? <Badge tone="warn">Locked</Badge> : r.account_active === false ? <Badge tone="crit">Suspended</Badge> : <Badge tone="ok">Active</Badge>}</> : <span className="text-muted">No sign-in account</span>}
                      </td>
                      <td><Badge tone={r.is_active ? "ok" : "muted"}>{r.is_active ? "Active" : "Inactive"}</Badge></td>
                      <td>
                        <div className="flex flex-wrap gap-1.5">
                          <Button variant="secondary" size="sm" icon={Edit3} onClick={() => openEdit(r)}>Edit</Button>
                          <Button variant={r.is_active ? "danger" : "secondary"} size="sm" icon={r.is_active ? Pause : Play} loading={busyId === `res-${r.id}`} onClick={() => toggleResident(r)}>{r.is_active ? "Deactivate" : "Activate"}</Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {residentList.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-sm text-muted">No resident profiles yet. Add the first resident.</td></tr>}
                </tbody>
              </table>
            </div>
          </SectionCard>
        )
      ) : users.error && !users.data ? (
        <ErrorState message={users.error.detail} onRetry={() => void users.reload()} />
      ) : !users.data ? (
        <div className="skeleton h-72 w-full" />
      ) : (
        <SectionCard title="User accounts" subtitle="Sign-in accounts. Roles are fixed: the host role cannot be granted from this console, and host accounts are protected from modification here.">
          <div className="table-wrap">
            <table className="table-base min-w-[1040px]">
              <thead><tr><th>User</th><th>Role</th><th>Household</th><th>Verification</th><th>Last login</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {userList.map((u) => (
                  <tr key={u.id}>
                    <td><p className="font-medium text-paper">{u.full_name}</p><p className="text-[11px] text-muted">{u.email} · {u.mobile || "no mobile"}</p></td>
                    <td><Badge tone={u.role === "host" ? "cyan" : "info"}>{u.role === "host" ? "Host owner" : "Resident"}</Badge></td>
                    <td className="text-xs">{u.household_name || "—"}{u.wearable_id && <span className="block font-mono text-[10px] text-muted">band {u.wearable_id}</span>}</td>
                    <td className="text-xs">{u.email_verified ? <Badge tone="ok">Verified</Badge> : <Badge tone="warn">Unverified</Badge>}</td>
                    <td className="text-xs text-muted">{u.last_login_at ? relativeTime(u.last_login_at) : "Never"}</td>
                    <td className="text-xs">
                      <div className="flex flex-col gap-1">
                        <Badge tone={u.is_active ? "ok" : "crit"}>{u.is_active ? "Active" : "Suspended"}</Badge>
                        {u.locked && <Badge tone="warn">Locked until {fmtDateTime(u.locked_until).split(",")[1] || "soon"}</Badge>}
                      </div>
                    </td>
                    <td>
                      {u.role === "host" ? (
                        <span className="text-[11px] text-muted">Protected owner account</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          <Button variant={u.is_active ? "danger" : "secondary"} size="sm" icon={u.is_active ? Pause : Play} loading={busyId === `user-${u.id}`} onClick={() => toggleUser(u)}>{u.is_active ? "Suspend" : "Reactivate"}</Button>
                          {u.locked && <Button variant="secondary" size="sm" icon={Unlock} loading={busyId === `user-${u.id}`} onClick={() => unlockUser(u)}>Unlock</Button>}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Create resident modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add resident profile"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" form="create-resident-form" loading={createBusy} icon={Plus}>Create profile</Button>
          </>
        }
      >
        <form id="create-resident-form" onSubmit={submitCreate} className="space-y-4">
          {createError && <Alert tone="crit" title="Could not create profile">{createError}</Alert>}
          <Field label="Household" htmlFor="cr-household">
            <Select id="cr-household" value={createForm.household_id} onChange={(e) => setCreateForm({ ...createForm, household_id: e.target.value })}>
              {householdList.map((h) => <option key={h.id} value={h.id}>{h.name}{h.is_active ? "" : " (inactive)"}</option>)}
            </Select>
          </Field>
          <Field label="Full name" htmlFor="cr-name">
            <Input id="cr-name" placeholder="e.g. Ananya Iyer" value={createForm.full_name} onChange={(e) => setCreateForm({ ...createForm, full_name: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email (optional)" htmlFor="cr-email">
              <Input id="cr-email" type="email" placeholder="resident@example.com" value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} />
            </Field>
            <Field label="Mobile (optional)" htmlFor="cr-mobile">
              <Input id="cr-mobile" placeholder="9876543210" value={createForm.mobile} onChange={(e) => setCreateForm({ ...createForm, mobile: e.target.value })} />
            </Field>
          </div>
          <Field label="BLE wearable ID (optional — auto-generated if empty)" htmlFor="cr-wearable" hint="Letters, numbers, dash and underscore. Unique across all households.">
            <Input id="cr-wearable" placeholder="e.g. BLE-ANANYA-01" value={createForm.wearable_id} onChange={(e) => setCreateForm({ ...createForm, wearable_id: e.target.value.toUpperCase() })} />
          </Field>
          <p className="text-[11px] leading-relaxed text-muted">This creates a monitored resident profile only. The resident can create their own sign-in account from the registration page to access the resident portal.</p>
        </form>
      </Modal>

      {/* Edit resident modal */}
      <Modal
        open={editId !== null}
        onClose={() => setEditId(null)}
        title="Edit resident profile"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditId(null)}>Cancel</Button>
            <Button type="submit" form="edit-resident-form" loading={editBusy}>Save changes</Button>
          </>
        }
      >
        <form id="edit-resident-form" onSubmit={submitEdit} className="space-y-4">
          {editError && <Alert tone="crit" title="Could not update profile">{editError}</Alert>}
          <Field label="Household" htmlFor="er-household" hint="Moving a resident also moves their wearable and sign-in account to the new household.">
            <Select id="er-household" value={editForm.household_id} onChange={(e) => setEditForm({ ...editForm, household_id: e.target.value })}>
              {householdList.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </Select>
          </Field>
          <Field label="Full name" htmlFor="er-name">
            <Input id="er-name" value={editForm.full_name} onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email" htmlFor="er-email">
              <Input id="er-email" type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
            </Field>
            <Field label="Mobile" htmlFor="er-mobile">
              <Input id="er-mobile" value={editForm.mobile} onChange={(e) => setEditForm({ ...editForm, mobile: e.target.value })} />
            </Field>
          </div>
          <Field label="BLE wearable ID" htmlFor="er-wearable">
            <Input id="er-wearable" value={editForm.wearable_id} onChange={(e) => setEditForm({ ...editForm, wearable_id: e.target.value.toUpperCase() })} />
          </Field>
          <label className="flex items-center gap-2.5 text-sm text-paper">
            <input type="checkbox" checked={editForm.is_active} onChange={(e) => setEditForm({ ...editForm, is_active: e.target.checked })} className="h-4 w-4 accent-electric" />
            Resident profile active
          </label>
        </form>
      </Modal>
    </div>
  );
}
