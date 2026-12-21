import { Cpu, Edit3, Plus, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Badge, Button, ErrorState, Field, Input, Modal, PageHeader, SectionCard, Select, Spinner, StatCard, Textarea } from "../../components/ui";
import { api, ApiError, useFetch } from "../../hooks/useApi";
import { fmtDateTime, relativeTime, titleCase } from "../../lib/format";
import type { DeviceRow } from "../../lib/types";

interface HouseholdOption { id: number; name: string; is_active: boolean; devices_total: number; rooms: number }
interface RoomOption { id: number; household_id: number; name: string; device_id: string | null; is_active: boolean }

const DEVICE_TYPES = ["room_node", "main_meter", "gateway", "ble_receiver"];

export default function HostDevicesPage() {
  const devices = useFetch<{ count: number; devices: DeviceRow[] }>("/host/devices");
  const households = useFetch<{ households: HouseholdOption[] }>("/host/households");
  const rooms = useFetch<{ rooms: RoomOption[] }>("/host/rooms");

  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filterHousehold, setFilterHousehold] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ household_id: "", device_id: "", name: "", device_type: "room_node", room_id: "", firmware_version: "1.0.0", ip_address: "" });
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [editDevice, setEditDevice] = useState<DeviceRow | null>(null);
  const [editForm, setEditForm] = useState({ name: "", device_type: "", room_id: "", firmware_version: "", ip_address: "", is_active: true, config: "" });
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const householdList = households.data?.households || [];
  const roomList = rooms.data?.rooms || [];
  const deviceList = (devices.data?.devices || []).filter((d) => !filterHousehold || d.household_id === Number(filterHousehold));

  const reloadAll = async () => { await Promise.all([devices.reload(true), rooms.reload(true), households.reload(true)]); };

  const openCreate = () => {
    const firstHousehold = householdList[0] ? String(householdList[0].id) : "";
    const firstRoom = roomList.find((r) => String(r.household_id) === firstHousehold);
    setCreateError(null);
    setCreateForm({ household_id: firstHousehold, device_id: "", name: "", device_type: "room_node", room_id: firstRoom ? String(firstRoom.id) : "", firmware_version: "1.0.0", ip_address: "" });
    setCreateOpen(true);
  };

  const createRoomOptions = roomList.filter((r) => String(r.household_id) === createForm.household_id);
  const editRoomOptions = editDevice ? roomList.filter((r) => r.household_id === editDevice.household_id) : [];

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    if (!createForm.household_id) { setCreateError("Select a household."); return; }
    if (createForm.device_id.trim().length < 3) { setCreateError("Enter a device ID (at least 3 characters)."); return; }
    if (createForm.name.trim().length < 2) { setCreateError("Enter a device name."); return; }
    if (createForm.device_type === "room_node" && !createForm.room_id) { setCreateError("Room nodes must be assigned to a room."); return; }
    setCreateBusy(true);
    try {
      const body: Record<string, unknown> = {
        household_id: Number(createForm.household_id),
        device_id: createForm.device_id.trim().toUpperCase(),
        name: createForm.name.trim(),
        device_type: createForm.device_type,
        firmware_version: createForm.firmware_version.trim() || "1.0.0",
      };
      if (createForm.room_id) body.room_id = Number(createForm.room_id);
      if (createForm.ip_address.trim()) body.ip_address = createForm.ip_address.trim();
      const res = await api<{ message: string }>("/host/devices", { method: "POST", body });
      setCreateOpen(false);
      setFeedback(res.message);
      await reloadAll();
    } catch (err) {
      setCreateError((err as ApiError).detail || "Could not register device.");
    } finally {
      setCreateBusy(false);
    }
  };

  const openEdit = (d: DeviceRow) => {
    setEditError(null);
    setEditDevice(d);
    setEditForm({
      name: d.name, device_type: d.device_type, room_id: d.room_id ? String(d.room_id) : "",
      firmware_version: d.firmware_version || "", ip_address: d.ip_address || "", is_active: d.is_active,
      config: d.config && Object.keys(d.config).length ? JSON.stringify(d.config, null, 2) : "",
    });
  };

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editDevice) return;
    setEditError(null);
    if (editForm.name.trim().length < 2) { setEditError("Enter a device name."); return; }
    let config: Record<string, unknown> | undefined;
    if (editForm.config.trim()) {
      try {
        const parsed = JSON.parse(editForm.config);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
        config = parsed as Record<string, unknown>;
      } catch {
        setEditError("Configuration must be a valid JSON object, e.g. {\"publish_interval_s\": 5}.");
        return;
      }
    }
    setEditBusy(true);
    try {
      const body: Record<string, unknown> = {
        name: editForm.name.trim(), device_type: editForm.device_type, firmware_version: editForm.firmware_version.trim() || undefined,
        ip_address: editForm.ip_address.trim() || undefined, is_active: editForm.is_active,
      };
      if (editForm.room_id) body.room_id = Number(editForm.room_id);
      if (config !== undefined) body.config = config;
      const res = await api<{ message: string }>(`/host/devices/${editDevice.id}`, { method: "PATCH", body });
      setEditDevice(null);
      setFeedback(`${res.message} (${editDevice.device_id})`);
      await reloadAll();
    } catch (err) {
      setEditError((err as ApiError).detail || "Could not update device.");
    } finally {
      setEditBusy(false);
    }
  };

  const toggleActive = async (d: DeviceRow) => {
    const next = !d.is_active;
    if (!next && !window.confirm(`Deactivate device ${d.device_id}? It will be marked offline and ignored by dashboards.`)) return;
    setFeedback(null); setActionError(null);
    try {
      await api(`/host/devices/${d.id}`, { method: "PATCH", body: { is_active: next } });
      setFeedback(`Device ${d.device_id} ${next ? "activated" : "deactivated"}.`);
      await reloadAll();
    } catch (err) {
      setActionError((err as ApiError).detail || "Could not update device.");
    }
  };

  const online = deviceList.filter((d) => d.status === "online" && d.is_active).length;

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="IoT Device Management"
        subtitle="Register and configure ESP32 devices, assign them to rooms, and check connectivity. Devices publish to MQTT topics home/{household_id}/room/{room_id}/energy and related topics, or post to the authenticated REST ingestion endpoints."
        actions={
          <>
            {(devices.loading || rooms.loading) && <Spinner />}
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reloadAll()}>Refresh</Button>
            <Button size="sm" icon={Plus} onClick={openCreate} disabled={householdList.length === 0}>Register device</Button>
          </>
        }
      />

      {feedback && <Alert tone="ok">{feedback}</Alert>}
      {actionError && <Alert tone="crit" title="Action failed">{actionError}</Alert>}

      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard label="Registered devices" value={deviceList.length} icon={Cpu} tone="info" hint={`${deviceList.filter((d) => d.is_active).length} active`} />
        <StatCard label="Online now" value={online} icon={Wifi} tone={online === deviceList.length ? "ok" : "warn"} hint="Status set by device-status reports or simulation" />
        <StatCard label="Offline / error" value={deviceList.filter((d) => d.is_active && d.status !== "online").length} icon={WifiOff} tone={deviceList.some((d) => d.is_active && d.status !== "online") ? "crit" : "ok"} hint="Check power, Wi-Fi and MQTT broker" />
        <StatCard label="Room nodes" value={deviceList.filter((d) => d.device_type === "room_node").length} icon={Cpu} tone="cyan" hint={`${deviceList.filter((d) => d.device_type === "main_meter").length} main meter node(s)`} />
      </div>

      <SectionCard
        title="Devices"
        subtitle="Click Edit to rename, move to another room, set firmware/IP or add a JSON configuration (for example publish interval or calibration)."
        actions={
          <Select value={filterHousehold} onChange={(e) => setFilterHousehold(e.target.value)} className="w-auto py-1.5 text-xs" aria-label="Filter by household">
            <option value="">All households</option>
            {householdList.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </Select>
        }
      >
        {devices.error && !devices.data ? (
          <ErrorState message={devices.error.detail} onRetry={() => void devices.reload()} />
        ) : !devices.data ? (
          <div className="skeleton h-72 w-full" />
        ) : (
          <div className="table-wrap">
            <table className="table-base min-w-[1120px]">
              <thead><tr><th>Device</th><th>Type</th><th>Household</th><th>Room</th><th>Firmware / IP</th><th>Status</th><th>Last seen / sync</th><th>Active</th><th>Actions</th></tr></thead>
              <tbody>
                {deviceList.map((d) => (
                  <tr key={d.id}>
                    <td><p className="font-mono text-xs font-semibold text-paper">{d.device_id}</p><p className="mt-0.5 text-[11px] text-muted">{d.name}</p></td>
                    <td><Badge tone={d.device_type === "main_meter" ? "cyan" : "muted"}>{titleCase(d.device_type)}</Badge></td>
                    <td className="text-xs">{d.household_name || `#${d.household_id}`}</td>
                    <td className="text-xs">{d.room_name || <span className="text-muted">—</span>}</td>
                    <td className="text-xs text-muted"><span className="block">fw {d.firmware_version || "—"}</span><span className="font-mono text-[10px]">{d.ip_address || "no IP"}</span></td>
                    <td><Badge tone={!d.is_active ? "muted" : d.status === "online" ? "ok" : d.status === "error" ? "crit" : "warn"}>{!d.is_active ? "Disabled" : titleCase(d.status)}</Badge></td>
                    <td className="text-xs text-muted">{d.last_seen_at ? relativeTime(d.last_seen_at) : "Never"}<span className="block text-[10px]">sync {d.last_sync_at ? fmtDateTime(d.last_sync_at) : "—"}</span></td>
                    <td><Badge tone={d.is_active ? "ok" : "muted"}>{d.is_active ? "Active" : "Inactive"}</Badge></td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        <Button variant="secondary" size="sm" icon={Edit3} onClick={() => openEdit(d)}>Edit</Button>
                        <Button variant={d.is_active ? "danger" : "secondary"} size="sm" onClick={() => void toggleActive(d)}>{d.is_active ? "Deactivate" : "Activate"}</Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {deviceList.length === 0 && <tr><td colSpan={9} className="py-8 text-center text-sm text-muted">No devices registered{filterHousehold ? " for this household" : " yet"}.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[11px] leading-relaxed text-muted">
          REST ingestion endpoints: <span className="font-mono text-ice">POST /iot/energy-reading</span>, <span className="font-mono text-ice">/iot/occupancy-event</span>, <span className="font-mono text-ice">/iot/ble-event</span>, <span className="font-mono text-ice">/iot/device-status</span>. When <span className="font-mono text-ice">IOT_API_KEY</span> is set on the server, send it as the <span className="font-mono text-ice">X-IoT-Key</span> header. Full payload reference: <span className="font-mono text-ice">/docs</span> and <span className="font-mono text-ice">docs/HARDWARE.md</span>.
        </p>
      </SectionCard>

      {/* Register device modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Register ESP32 device" footer={<><Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button><Button type="submit" form="register-device-form" loading={createBusy} icon={Plus}>Register device</Button></>}>
        <form id="register-device-form" onSubmit={submitCreate} className="space-y-4">
          {createError && <Alert tone="crit" title="Could not register device">{createError}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Household" htmlFor="rd-household">
              <Select id="rd-household" value={createForm.household_id} onChange={(e) => { const firstRoom = roomList.find((r) => String(r.household_id) === e.target.value); setCreateForm({ ...createForm, household_id: e.target.value, room_id: createForm.device_type === "room_node" && firstRoom ? String(firstRoom.id) : "" }); }}>
                {householdList.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
              </Select>
            </Field>
            <Field label="Device type" htmlFor="rd-type">
              <Select id="rd-type" value={createForm.device_type} onChange={(e) => setCreateForm({ ...createForm, device_type: e.target.value, room_id: e.target.value === "room_node" ? createForm.room_id : "" })}>
                {DEVICE_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Device ID" htmlFor="rd-id" hint="Unique hardware ID, e.g. ESP32-HH2-ROOM6. Letters, numbers, dash, dot, underscore.">
              <Input id="rd-id" placeholder="ESP32-..." value={createForm.device_id} onChange={(e) => setCreateForm({ ...createForm, device_id: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Display name" htmlFor="rd-name"><Input id="rd-name" placeholder="e.g. Study Room Node" value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} /></Field>
          </div>
          <Field label={createForm.device_type === "room_node" ? "Room (required for room nodes)" : "Room (optional)"} htmlFor="rd-room">
            <Select id="rd-room" value={createForm.room_id} onChange={(e) => setCreateForm({ ...createForm, room_id: e.target.value })}>
              <option value="">{createForm.device_type === "room_node" ? "Select a room…" : "Not assigned to a room"}</option>
              {createRoomOptions.map((r) => <option key={r.id} value={r.id}>{r.name}{r.device_id ? ` (has node ${r.device_id})` : ""}</option>)}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Firmware version" htmlFor="rd-fw"><Input id="rd-fw" placeholder="1.0.0" value={createForm.firmware_version} onChange={(e) => setCreateForm({ ...createForm, firmware_version: e.target.value })} /></Field>
            <Field label="IP address (optional)" htmlFor="rd-ip"><Input id="rd-ip" placeholder="192.168.1.50" value={createForm.ip_address} onChange={(e) => setCreateForm({ ...createForm, ip_address: e.target.value })} /></Field>
          </div>
          <p className="text-[11px] leading-relaxed text-muted">A PZEM-004T sensor is attached automatically for room nodes and main meter nodes. The backend accepts readings only for registered, active device IDs.</p>
        </form>
      </Modal>

      {/* Edit device modal */}
      <Modal open={editDevice !== null} onClose={() => setEditDevice(null)} title={editDevice ? `Edit device — ${editDevice.device_id}` : "Edit device"} footer={<><Button variant="ghost" onClick={() => setEditDevice(null)}>Cancel</Button><Button type="submit" form="edit-device-form" loading={editBusy}>Save device</Button></>}>
        <form id="edit-device-form" onSubmit={submitEdit} className="space-y-4">
          {editError && <Alert tone="crit" title="Could not update device">{editError}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Display name" htmlFor="ed-name"><Input id="ed-name" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} /></Field>
            <Field label="Device type" htmlFor="ed-type">
              <Select id="ed-type" value={editForm.device_type} onChange={(e) => setEditForm({ ...editForm, device_type: e.target.value })}>
                {Array.from(new Set([...DEVICE_TYPES, editForm.device_type])).map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Room (same household only)" htmlFor="ed-room" hint="Moving a room node also moves its PZEM sensor to that room.">
            <Select id="ed-room" value={editForm.room_id} onChange={(e) => setEditForm({ ...editForm, room_id: e.target.value })}>
              <option value="">Not assigned to a room</option>
              {editRoomOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Firmware version" htmlFor="ed-fw"><Input id="ed-fw" value={editForm.firmware_version} onChange={(e) => setEditForm({ ...editForm, firmware_version: e.target.value })} /></Field>
            <Field label="IP address" htmlFor="ed-ip"><Input id="ed-ip" value={editForm.ip_address} onChange={(e) => setEditForm({ ...editForm, ip_address: e.target.value })} /></Field>
          </div>
          <Field label="Device configuration (JSON object, optional)" htmlFor="ed-config" hint='Example: {"publish_interval_s": 5, "pzem_calibration": 1.0}'>
            <Textarea id="ed-config" className="font-mono text-xs" value={editForm.config} onChange={(e) => setEditForm({ ...editForm, config: e.target.value })} placeholder="{}" />
          </Field>
          <label className="flex items-center gap-2.5 text-sm text-paper"><input type="checkbox" checked={editForm.is_active} onChange={(e) => setEditForm({ ...editForm, is_active: e.target.checked })} className="h-4 w-4 accent-electric" /> Device active</label>
        </form>
      </Modal>
    </div>
  );
}
