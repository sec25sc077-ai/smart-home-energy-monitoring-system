import { Edit3, Gauge, LayoutGrid, Plus, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Badge, Button, ErrorState, Field, Input, Modal, PageHeader, SectionCard, Select, Spinner, StatCard } from "../../components/ui";
import { api, ApiError, useFetch } from "../../hooks/useApi";
import { fmtDateTime, titleCase } from "../../lib/format";

interface HostRoom {
  id: number; household_id: number; household_name: string | null; name: string; room_type: string;
  occupancy_status: string; is_active: boolean; device_id: string | null; device_status: string; sensors: number;
}

interface HostSensor {
  id: number; sensor_id: string; sensor_type: string; household_id: number; household_name: string | null;
  room_id: number | null; room_name: string | null; device_id: string | null; device_name: string | null;
  device_status: string | null; status: string; is_active: boolean; last_reading_at: string | null;
}

interface HouseholdOption { id: number; name: string; is_active: boolean }

const ROOM_TYPES = ["living", "bedroom", "kitchen", "bathroom", "study", "general"];

export default function HostRoomsPage() {
  const rooms = useFetch<{ count: number; rooms: HostRoom[] }>("/host/rooms");
  const sensors = useFetch<{ count: number; sensors: HostSensor[] }>("/host/sensors");
  const households = useFetch<{ households: HouseholdOption[] }>("/host/households");

  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [tab, setTab] = useState<"rooms" | "sensors">("rooms");

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({ household_id: "", name: "", room_type: "general" });
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [editRoom, setEditRoom] = useState<HostRoom | null>(null);
  const [roomForm, setRoomForm] = useState({ name: "", room_type: "general", is_active: true });
  const [roomBusy, setRoomBusy] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);

  const [editSensor, setEditSensor] = useState<HostSensor | null>(null);
  const [sensorForm, setSensorForm] = useState({ room_id: "", sensor_type: "", is_active: true });
  const [sensorBusy, setSensorBusy] = useState(false);
  const [sensorError, setSensorError] = useState<string | null>(null);

  const householdList = households.data?.households || [];
  const roomList = rooms.data?.rooms || [];
  const sensorList = sensors.data?.sensors || [];
  const roomOptions = roomList.filter((r) => !editSensor || r.household_id === editSensor.household_id);

  const reloadAll = async () => { await Promise.all([rooms.reload(true), sensors.reload(true)]); };

  const openCreate = () => {
    setCreateError(null);
    setCreateForm({ household_id: householdList[0] ? String(householdList[0].id) : "", name: "", room_type: "general" });
    setCreateOpen(true);
  };

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    if (!createForm.household_id || createForm.name.trim().length < 2) { setCreateError("Select a household and enter a room name."); return; }
    setCreateBusy(true);
    try {
      const res = await api<{ message: string }>("/host/rooms", { method: "POST", body: { household_id: Number(createForm.household_id), name: createForm.name.trim(), room_type: createForm.room_type } });
      setCreateOpen(false);
      setFeedback(res.message);
      await reloadAll();
    } catch (err) {
      setCreateError((err as ApiError).detail || "Could not add room.");
    } finally {
      setCreateBusy(false);
    }
  };

  const openRoomEdit = (r: HostRoom) => { setRoomError(null); setEditRoom(r); setRoomForm({ name: r.name, room_type: r.room_type, is_active: r.is_active }); };

  const submitRoomEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editRoom) return;
    setRoomError(null);
    if (roomForm.name.trim().length < 2) { setRoomError("Enter a room name."); return; }
    setRoomBusy(true);
    try {
      const res = await api<{ message: string }>(`/host/rooms/${editRoom.id}`, { method: "PATCH", body: { name: roomForm.name.trim(), room_type: roomForm.room_type, is_active: roomForm.is_active } });
      setEditRoom(null);
      setFeedback(`${res.message} (${editRoom.household_name} · ${roomForm.name.trim()})`);
      await reloadAll();
    } catch (err) {
      setRoomError((err as ApiError).detail || "Could not update room.");
    } finally {
      setRoomBusy(false);
    }
  };

  const openSensorEdit = (s: HostSensor) => { setSensorError(null); setEditSensor(s); setSensorForm({ room_id: s.room_id ? String(s.room_id) : "", sensor_type: s.sensor_type, is_active: s.is_active }); };

  const submitSensorEdit = async (event: FormEvent) => {
    event.preventDefault();
    if (!editSensor) return;
    setSensorError(null);
    setSensorBusy(true);
    try {
      const body: Record<string, unknown> = { sensor_type: sensorForm.sensor_type, is_active: sensorForm.is_active };
      if (sensorForm.room_id) body.room_id = Number(sensorForm.room_id);
      const res = await api<{ message: string }>(`/host/sensors/${editSensor.id}`, { method: "PATCH", body });
      setEditSensor(null);
      setFeedback(`${res.message} (${editSensor.sensor_id})`);
      await reloadAll();
    } catch (err) {
      setSensorError((err as ApiError).detail || "Could not update sensor.");
    } finally {
      setSensorBusy(false);
    }
  };

  const toggleSensor = async (s: HostSensor) => {
    setFeedback(null); setActionError(null);
    try {
      await api(`/host/sensors/${s.id}`, { method: "PATCH", body: { is_active: !s.is_active } });
      setFeedback(`Sensor ${s.sensor_id} ${s.is_active ? "deactivated" : "activated"}.`);
      await reloadAll();
    } catch (err) {
      setActionError((err as ApiError).detail || "Could not update sensor.");
    }
  };

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Rooms & Sensors"
        subtitle="Add and manage rooms, associate PZEM energy sensors, PIR motion sensors and BLE receivers, and monitor device connectivity."
        actions={
          <>
            {(rooms.loading || sensors.loading) && <Spinner />}
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reloadAll()}>Refresh</Button>
            <Button size="sm" icon={Plus} onClick={openCreate} disabled={householdList.length === 0}>Add room</Button>
          </>
        }
      />

      {feedback && <Alert tone="ok">{feedback}</Alert>}
      {actionError && <Alert tone="crit" title="Action failed">{actionError}</Alert>}

      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard label="Rooms" value={roomList.length} icon={LayoutGrid} tone="info" hint={`${roomList.filter((r) => r.is_active).length} active`} />
        <StatCard label="Rooms with online node" value={roomList.filter((r) => r.device_status === "online").length} icon={Wifi} tone="ok" hint={`${roomList.filter((r) => r.device_status !== "online").length} missing or offline`} />
        <StatCard label="Sensors" value={sensorList.length} icon={Gauge} tone="cyan" hint={`${sensorList.filter((s) => s.status === "online").length} reporting online`} />
        <StatCard label="Sensors offline / inactive" value={sensorList.filter((s) => !s.is_active || s.status !== "online").length} icon={WifiOff} tone={sensorList.some((s) => !s.is_active || s.status !== "online") ? "warn" : "ok"} hint="Check node power and MQTT connectivity" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1 rounded-xl border border-ice/10 bg-deep/60 p-1">
          <button type="button" onClick={() => setTab("rooms")} className={`rounded-lg px-3 py-1.5 text-xs font-semibold sm:text-sm ${tab === "rooms" ? "bg-gradient-to-r from-electric/80 to-cyan/70 text-white" : "text-muted hover:text-paper"}`}>Rooms ({roomList.length})</button>
          <button type="button" onClick={() => setTab("sensors")} className={`rounded-lg px-3 py-1.5 text-xs font-semibold sm:text-sm ${tab === "sensors" ? "bg-gradient-to-r from-electric/80 to-cyan/70 text-white" : "text-muted hover:text-paper"}`}>Sensors ({sensorList.length})</button>
        </div>
      </div>

      {tab === "rooms" ? (
        rooms.error && !rooms.data ? <ErrorState message={rooms.error.detail} onRetry={() => void rooms.reload()} /> : !rooms.data ? <div className="skeleton h-72 w-full" /> : (
          <SectionCard title="Rooms" subtitle="Each room belongs to one household. Wastage thresholds are derived from the household threshold plus a room-type allowance.">
            <div className="table-wrap">
              <table className="table-base min-w-[900px]">
                <thead><tr><th>Room</th><th>Household</th><th>Type</th><th>Occupancy</th><th>ESP32 node</th><th className="text-right">Sensors</th><th>Status</th><th>Actions</th></tr></thead>
                <tbody>
                  {roomList.map((r) => (
                    <tr key={r.id}>
                      <td className="font-medium text-paper">{r.name} <span className="text-[11px] text-muted">#{r.id}</span></td>
                      <td className="text-xs">{r.household_name}</td>
                      <td><Badge tone="muted">{titleCase(r.room_type)}</Badge></td>
                      <td><Badge tone={r.occupancy_status === "occupied" ? "ok" : r.occupancy_status === "uncertain" ? "warn" : "muted"}>{titleCase(r.occupancy_status)}</Badge></td>
                      <td className="text-xs">{r.device_id ? <><span className="block font-mono text-[11px] text-ice">{r.device_id}</span><Badge tone={r.device_status === "online" ? "ok" : "warn"}>{titleCase(r.device_status)}</Badge></> : <span className="text-muted">No node assigned</span>}</td>
                      <td className="text-right font-mono text-xs">{r.sensors}</td>
                      <td><Badge tone={r.is_active ? "ok" : "muted"}>{r.is_active ? "Active" : "Inactive"}</Badge></td>
                      <td><Button variant="secondary" size="sm" icon={Edit3} onClick={() => openRoomEdit(r)}>Edit</Button></td>
                    </tr>
                  ))}
                  {roomList.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-sm text-muted">No rooms yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </SectionCard>
        )
      ) : sensors.error && !sensors.data ? <ErrorState message={sensors.error.detail} onRetry={() => void sensors.reload()} /> : !sensors.data ? <div className="skeleton h-72 w-full" /> : (
        <SectionCard title="Sensors" subtitle="PZEM energy sensors, PIR occupancy sensors and BLE receivers attached to ESP32 nodes. Reassign a sensor to another room in the same household.">
          <div className="table-wrap">
            <table className="table-base min-w-[1000px]">
              <thead><tr><th>Sensor ID</th><th>Type</th><th>Household</th><th>Room</th><th>Node</th><th>Status</th><th>Last reading</th><th>Actions</th></tr></thead>
              <tbody>
                {sensorList.map((s) => (
                  <tr key={s.id}>
                    <td className="font-mono text-xs text-paper">{s.sensor_id}</td>
                    <td><Badge tone="muted">{titleCase(s.sensor_type)}</Badge></td>
                    <td className="text-xs">{s.household_name}</td>
                    <td className="text-xs">{s.room_name || <span className="text-muted">—</span>}</td>
                    <td className="text-xs"><span className="block font-mono text-[11px] text-muted">{s.device_id || "—"}</span>{s.device_status && <Badge tone={s.device_status === "online" ? "ok" : "warn"}>{titleCase(s.device_status)}</Badge>}</td>
                    <td><Badge tone={!s.is_active ? "muted" : s.status === "online" ? "ok" : s.status === "error" ? "crit" : "warn"}>{!s.is_active ? "Disabled" : titleCase(s.status)}</Badge></td>
                    <td className="text-xs text-muted">{s.last_reading_at ? fmtDateTime(s.last_reading_at) : "No data"}</td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        <Button variant="secondary" size="sm" icon={Edit3} onClick={() => openSensorEdit(s)}>Edit</Button>
                        <Button variant={s.is_active ? "danger" : "secondary"} size="sm" onClick={() => void toggleSensor(s)}>{s.is_active ? "Disable" : "Enable"}</Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {sensorList.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-sm text-muted">No sensors registered yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Add room */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Add room" footer={<><Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button><Button type="submit" form="add-room-form" loading={createBusy} icon={Plus}>Add room</Button></>}>
        <form id="add-room-form" onSubmit={submitCreate} className="space-y-4">
          {createError && <Alert tone="crit" title="Could not add room">{createError}</Alert>}
          <Alert tone="info">A new room is created together with an ESP32 room node and PZEM, PIR and BLE receiver sensors. Configure the node's MQTT topics using the hardware guide.</Alert>
          <Field label="Household" htmlFor="ar-household">
            <Select id="ar-household" value={createForm.household_id} onChange={(e) => setCreateForm({ ...createForm, household_id: e.target.value })}>
              {householdList.map((h) => <option key={h.id} value={h.id}>{h.name}{h.is_active ? "" : " (inactive)"}</option>)}
            </Select>
          </Field>
          <Field label="Room name" htmlFor="ar-name"><Input id="ar-name" placeholder="e.g. Study Room" value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} /></Field>
          <Field label="Room type" htmlFor="ar-type" hint="Room type sets the appliance allowance added to the wastage power threshold (e.g. kitchen fridge).">
            <Select id="ar-type" value={createForm.room_type} onChange={(e) => setCreateForm({ ...createForm, room_type: e.target.value })}>
              {ROOM_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
            </Select>
          </Field>
        </form>
      </Modal>

      {/* Edit room */}
      <Modal open={editRoom !== null} onClose={() => setEditRoom(null)} title={editRoom ? `Edit room — ${editRoom.household_name}` : "Edit room"} footer={<><Button variant="ghost" onClick={() => setEditRoom(null)}>Cancel</Button><Button type="submit" form="edit-room-form" loading={roomBusy}>Save room</Button></>}>
        <form id="edit-room-form" onSubmit={submitRoomEdit} className="space-y-4">
          {roomError && <Alert tone="crit" title="Could not update room">{roomError}</Alert>}
          <Field label="Room name" htmlFor="er-name"><Input id="er-name" value={roomForm.name} onChange={(e) => setRoomForm({ ...roomForm, name: e.target.value })} /></Field>
          <Field label="Room type" htmlFor="er-type">
            <Select id="er-type" value={roomForm.room_type} onChange={(e) => setRoomForm({ ...roomForm, room_type: e.target.value })}>
              {Array.from(new Set([...ROOM_TYPES, roomForm.room_type])).map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
            </Select>
          </Field>
          <label className="flex items-center gap-2.5 text-sm text-paper"><input type="checkbox" checked={roomForm.is_active} onChange={(e) => setRoomForm({ ...roomForm, is_active: e.target.checked })} className="h-4 w-4 accent-electric" /> Room active (included in dashboards and wastage checks)</label>
        </form>
      </Modal>

      {/* Edit sensor */}
      <Modal open={editSensor !== null} onClose={() => setEditSensor(null)} title={editSensor ? `Edit sensor — ${editSensor.sensor_id}` : "Edit sensor"} footer={<><Button variant="ghost" onClick={() => setEditSensor(null)}>Cancel</Button><Button type="submit" form="edit-sensor-form" loading={sensorBusy}>Save sensor</Button></>}>
        <form id="edit-sensor-form" onSubmit={submitSensorEdit} className="space-y-4">
          {sensorError && <Alert tone="crit" title="Could not update sensor">{sensorError}</Alert>}
          <Field label="Room (same household only)" htmlFor="es-room">
            <Select id="es-room" value={sensorForm.room_id} onChange={(e) => setSensorForm({ ...sensorForm, room_id: e.target.value })}>
              <option value="">Unassigned</option>
              {roomOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
          <Field label="Sensor type" htmlFor="es-type">
            <Select id="es-type" value={sensorForm.sensor_type} onChange={(e) => setSensorForm({ ...sensorForm, sensor_type: e.target.value })}>
              {Array.from(new Set(["pzem004t", "main_meter", "pir", "ble_receiver", "door", sensorForm.sensor_type])).map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
            </Select>
          </Field>
          <label className="flex items-center gap-2.5 text-sm text-paper"><input type="checkbox" checked={sensorForm.is_active} onChange={(e) => setSensorForm({ ...sensorForm, is_active: e.target.checked })} className="h-4 w-4 accent-electric" /> Sensor enabled</label>
        </form>
      </Modal>
    </div>
  );
}
