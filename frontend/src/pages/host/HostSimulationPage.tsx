import { AlertTriangle, BatteryCharging, FlaskConical, Pause, Play, PlugZap, Power, RefreshCw, RotateCcw, Users, WifiOff, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, Badge, Button, DemoBadge, ErrorState, Field, Input, PageHeader, SectionCard, Select, Spinner, StatCard } from "../../components/ui";
import { api, ApiError, useFetch } from "../../hooks/useApi";
import { fmtDateTime, fmtPower, titleCase } from "../../lib/format";
import type { HouseholdRow } from "../../lib/types";

interface SimStatus {
  household_id: number;
  household_name: string;
  status: string;
  tick: number;
  tick_seconds: number;
  reading_every_ticks: number;
  last_tick_at: string | null;
  rooms: { id: number; name: string; room_type: string; occupancy_status: string }[];
  residents: { id: number; full_name: string; wearable_id: string | null; room_id: number | null; room_name: string | null }[];
  devices: { device_id: string; name: string; device_type: string; status: string; room_id: number | null }[];
  active_spikes: { room_id: number; watts: number; until: string }[];
  active_forgotten_loads: { room_id: number; watts: number; until: string }[];
  note: string;
}

export default function HostSimulationPage() {
  const [householdId, setHouseholdId] = useState("");
  const [householdsLoaded, setHouseholdsLoaded] = useState(false);
  const households = useFetch<{ households: HouseholdRow[] }>("/host/households");
  const householdList = households.data?.households || [];

  useEffect(() => {
    if (!householdsLoaded && householdList.length > 0) {
      setHouseholdId(String(householdList[0].id));
      setHouseholdsLoaded(true);
    }
  }, [householdList, householdsLoaded]);

  const { data: status, loading, error, reload } = useFetch<SimStatus>("/simulation/status", householdId ? { household_id: householdId } : undefined, [householdId]);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [spikeRoom, setSpikeRoom] = useState("");
  const [spikeWatts, setSpikeWatts] = useState("1500");
  const [spikeDuration, setSpikeDuration] = useState("60");
  const [moveResident, setMoveResident] = useState("");
  const [moveRoom, setMoveRoom] = useState("");
  const [disconnectDevice, setDisconnectDevice] = useState("");
  const [wastageRoom, setWastageRoom] = useState("");
  const [wastagePower, setWastagePower] = useState("450");

  useEffect(() => {
    if (status) {
      const rooms = status.rooms;
      if (!spikeRoom || !rooms.some((r) => String(r.id) === spikeRoom)) setSpikeRoom(rooms[0] ? String(rooms[0].id) : "");
      if (!wastageRoom || !rooms.some((r) => String(r.id) === wastageRoom)) setWastageRoom(rooms[0] ? String(rooms[0].id) : "");
      if (!moveResident || !status.residents.some((r) => String(r.id) === moveResident)) setMoveResident(status.residents[0] ? String(status.residents[0].id) : "");
      if (!moveRoom || !rooms.some((r) => String(r.id) === moveRoom)) setMoveRoom(rooms[0] ? String(rooms[0].id) : "");
      if (!disconnectDevice || !status.devices.some((d) => d.device_id === disconnectDevice)) setDisconnectDevice(status.devices.find((d) => d.device_type === "room_node")?.device_id || status.devices[0]?.device_id || "");
    }
  }, [status, spikeRoom, wastageRoom, moveResident, moveRoom, disconnectDevice]);

  // Poll the simulation status while the page is open (tick counter, last tick, active loads).
  useEffect(() => {
    if (!householdId) return;
    const timer = setInterval(() => void reload(true), 5000);
    return () => clearInterval(timer);
  }, [householdId, reload]);

  const act = async (key: string, fn: () => Promise<{ message?: string }>) => {
    setFeedback(null); setActionError(null); setBusy(key);
    try {
      const res = await fn();
      setFeedback(res.message || "Done.");
      await reload(true);
    } catch (err) {
      setActionError((err as ApiError).detail || "Simulation action failed.");
    } finally {
      setBusy(null);
    }
  };

  const hid = householdId ? Number(householdId) : undefined;

  const reset = () => {
    if (!window.confirm("Reset simulation? All readings, events, forecasts and recommendations for this household are deleted and a fresh 45-day DEMO baseline history is generated. This cannot be undone.")) return;
    void act("reset", () => api("/simulation/reset", { method: "POST", body: { household_id: hid } }));
  };

  return (
    <div className="animate-fadeUp space-y-5">
      <PageHeader
        title="Simulation Mode"
        subtitle="Demonstrate the full system without hardware. The simulator drives the same ingestion pipeline as real devices, and every simulated row is stored with source='simulation' and is_demo=true (DEMO DATA)."
        actions={
          <>
            {loading && <Spinner />}
            <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void reload(true)}>Refresh</Button>
          </>
        }
      />

      <Alert tone="cyan" title="DEMO DATA is always labelled">
        Simulated readings never mix silently with hardware readings: dashboards show a DEMO DATA badge for any household whose data includes simulation rows. Starting or resetting simulation changes stored data — every action is recorded in the audit log.
      </Alert>

      {feedback && <Alert tone="ok">{feedback}</Alert>}
      {actionError && <Alert tone="crit" title="Action failed">{actionError}</Alert>}

      <SectionCard>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <Field label="Target household" htmlFor="sim-household" hint="Only the selected household receives simulation ticks and control actions.">
            <Select id="sim-household" value={householdId} onChange={(e) => setHouseholdId(e.target.value)} className="sm:w-[320px]">
              {householdList.length === 0 && <option value="">No households available</option>}
              {householdList.map((h) => <option key={h.id} value={h.id}>{h.name}{h.is_active ? "" : " (inactive)"}</option>)}
            </Select>
          </Field>
          {status && (
            <div className="flex flex-wrap gap-2">
              <Button icon={Play} loading={busy === "start"} disabled={status.status === "running"} onClick={() => void act("start", () => api("/simulation/start", { method: "POST", body: { household_id: hid } }))}>Start simulation</Button>
              <Button variant="secondary" icon={Pause} loading={busy === "pause"} disabled={status.status !== "running"} onClick={() => void act("pause", () => api("/simulation/pause", { method: "POST", body: { household_id: hid } }))}>Pause</Button>
              <Button variant="danger" icon={RotateCcw} loading={busy === "reset"} onClick={reset}>Reset simulation</Button>
            </div>
          )}
        </div>
      </SectionCard>

      {error && !status ? (
        <ErrorState message={error.detail} onRetry={() => void reload()} />
      ) : !status ? (
        <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-4">{[...Array(4)].map((_, i) => <div key={i} className="skeleton h-28" />)}</div><div className="skeleton h-64 w-full" /></div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Simulation status" value={titleCase(status.status)} icon={FlaskConical} tone={status.status === "running" ? "cyan" : "muted"} hint={`${status.household_name} · ${status.rooms.length} rooms · ${status.residents.length} residents`} demo />
            <StatCard label="Simulation tick" value={status.tick} icon={Zap} tone="info" hint={`Tick every ${status.tick_seconds}s · readings persisted every ${status.reading_every_ticks} ticks`} />
            <StatCard label="Last tick" value={status.last_tick_at ? fmtDateTime(status.last_tick_at).split(", ")[1] || fmtDateTime(status.last_tick_at) : "Never"} icon={RefreshCw} tone="ok" hint={status.last_tick_at ? fmtDateTime(status.last_tick_at) : "Start the simulation to begin ticks"} />
            <StatCard label="Active injected loads" value={status.active_spikes.length + status.active_forgotten_loads.length} icon={PlugZap} tone={status.active_spikes.length + status.active_forgotten_loads.length > 0 ? "warn" : "ok"} hint={`${status.active_spikes.length} power spike(s) · ${status.active_forgotten_loads.length} forgotten load(s)`} />
          </div>

          {/* Occupancy controls */}
          <SectionCard title="Room occupancy" subtitle="Mark a room occupied or unoccupied immediately. Unoccupied rooms can then trigger wastage if they draw power above threshold.">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {status.rooms.map((room) => (
                <div key={room.id} className="rounded-xl border border-ice/10 bg-void/40 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-paper">{room.name}</p>
                      <p className="text-[11px] text-muted">{titleCase(room.room_type)} · room #{room.id}</p>
                    </div>
                    <Badge tone={room.occupancy_status === "occupied" ? "ok" : room.occupancy_status === "uncertain" ? "warn" : "muted"}>{titleCase(room.occupancy_status)}</Badge>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant={room.occupancy_status === "occupied" ? "secondary" : "primary"} loading={busy === `occ-${room.id}-1`} disabled={room.occupancy_status === "occupied"} icon={Users} onClick={() => void act(`occ-${room.id}-1`, () => api("/simulation/occupancy", { method: "POST", body: { household_id: hid, room_id: room.id, occupied: true } }))}>Occupied</Button>
                    <Button size="sm" variant="secondary" loading={busy === `occ-${room.id}-0`} disabled={room.occupancy_status === "unoccupied"} icon={Power} onClick={() => void act(`occ-${room.id}-0`, () => api("/simulation/occupancy", { method: "POST", body: { household_id: hid, room_id: room.id, occupied: false } }))}>Unoccupied</Button>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Resident move */}
            <SectionCard title={<span className="inline-flex items-center gap-2"><BatteryCharging size={16} className="text-cyan" /> Move a resident</span>} subtitle="Simulates a wearable being detected in another room, changing BLE identification and occupancy.">
              {status.residents.length === 0 ? <p className="text-sm text-muted">This household has no active residents.</p> : (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    {status.residents.map((r) => (
                      <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ice/10 bg-void/40 px-3 py-2 text-xs">
                        <span><span className="font-semibold text-paper">{r.full_name}</span> <span className="text-muted">· band <span className="font-mono text-ice">{r.wearable_id || "—"}</span></span></span>
                        <Badge tone={r.room_name ? "cyan" : "muted"}>{r.room_name || "Outside home"}</Badge>
                      </div>
                    ))}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Resident" htmlFor="sim-resident">
                      <Select id="sim-resident" value={moveResident} onChange={(e) => setMoveResident(e.target.value)}>
                        {status.residents.map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}
                      </Select>
                    </Field>
                    <Field label="Move to room" htmlFor="sim-move-room">
                      <Select id="sim-move-room" value={moveRoom} onChange={(e) => setMoveRoom(e.target.value)}>
                        {status.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </Select>
                    </Field>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" loading={busy === "move"} disabled={!moveResident || !moveRoom} onClick={() => void act("move", () => api("/simulation/resident-move", { method: "POST", body: { household_id: hid, resident_id: Number(moveResident), room_id: Number(moveRoom) } }))}>Move into selected room</Button>
                    <Button size="sm" variant="secondary" loading={busy === "move-out"} disabled={!moveResident} onClick={() => void act("move-out", () => api("/simulation/resident-move", { method: "POST", body: { household_id: hid, resident_id: Number(moveResident), room_id: null } }))}>Leave home</Button>
                  </div>
                </div>
              )}
            </SectionCard>

            {/* Power spike */}
            <SectionCard title={<span className="inline-flex items-center gap-2"><Zap size={16} className="text-cyan" /> Simulate an electricity consumption increase</span>} subtitle="Schedules a temporary power spike in a room. With an unoccupied room, this can trigger an ML anomaly or wastage event.">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Room" htmlFor="sim-spike-room">
                  <Select id="sim-spike-room" value={spikeRoom} onChange={(e) => setSpikeRoom(e.target.value)}>
                    {status.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </Select>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Power (W)" htmlFor="sim-spike-watts"><Input id="sim-spike-watts" type="number" min="50" max="15000" step="50" value={spikeWatts} onChange={(e) => setSpikeWatts(e.target.value)} /></Field>
                  <Field label="Duration (s)" htmlFor="sim-spike-dur"><Input id="sim-spike-dur" type="number" min="5" max="3600" value={spikeDuration} onChange={(e) => setSpikeDuration(e.target.value)} /></Field>
                </div>
              </div>
              <div className="mt-3">
                <Button size="sm" icon={Zap} loading={busy === "spike"} disabled={!spikeRoom} onClick={() => void act("spike", () => api("/simulation/power-spike", { method: "POST", body: { household_id: hid, room_id: Number(spikeRoom), watts: Number(spikeWatts) || 1500, duration_seconds: Number(spikeDuration) || 60 } }))}>Apply power spike</Button>
              </div>
              {status.active_spikes.length > 0 && (
                <div className="mt-3 space-y-1.5">
                  {status.active_spikes.map((s) => (
                    <p key={s.room_id} className="rounded-lg border border-warn/25 bg-warn/[0.06] px-3 py-2 text-xs text-warn">
                      Active spike: {status.rooms.find((r) => r.id === s.room_id)?.name || `Room #${s.room_id}`} at {fmtPower(s.watts)} until {fmtDateTime(s.until).split(", ")[1] || fmtDateTime(s.until)}
                    </p>
                  ))}
                </div>
              )}
            </SectionCard>

            {/* Disconnect sensor */}
            <SectionCard title={<span className="inline-flex items-center gap-2"><WifiOff size={16} className="text-cyan" /> Disconnect or reconnect a device</span>} subtitle="Marks the device offline (or back online) through the same ingestion path as a real device-status report. Offline devices turn grey and raise an alert.">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <Field label="Device" htmlFor="sim-device" >
                  <Select id="sim-device" value={disconnectDevice} onChange={(e) => setDisconnectDevice(e.target.value)} className="sm:min-w-[260px]">
                    {status.devices.map((d) => <option key={d.device_id} value={d.device_id}>{d.device_id} · {d.name} ({d.status})</option>)}
                  </Select>
                </Field>
                <div className="flex gap-2">
                  <Button size="sm" variant="danger" icon={WifiOff} loading={busy === "disconnect"} disabled={!disconnectDevice} onClick={() => void act("disconnect", () => api("/simulation/disconnect", { method: "POST", body: { household_id: hid, device_id: disconnectDevice, offline: true } }))}>Disconnect</Button>
                  <Button size="sm" variant="secondary" icon={RefreshCw} loading={busy === "reconnect"} disabled={!disconnectDevice} onClick={() => void act("reconnect", () => api("/simulation/disconnect", { method: "POST", body: { household_id: hid, device_id: disconnectDevice, offline: false } }))}>Reconnect</Button>
                </div>
              </div>
              <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
                {status.devices.map((d) => (
                  <div key={d.device_id} className="flex items-center justify-between gap-2 rounded-lg border border-ice/10 bg-void/40 px-3 py-2 text-xs">
                    <span className="min-w-0"><span className="block truncate font-mono text-[11px] text-ice">{d.device_id}</span><span className="block truncate text-[10px] text-muted">{d.name} · {titleCase(d.device_type)}</span></span>
                    <Badge tone={d.status === "online" ? "ok" : d.status === "error" ? "crit" : "warn"}>{titleCase(d.status)}</Badge>
                  </div>
                ))}
              </div>
            </SectionCard>

            {/* Trigger wastage */}
            <SectionCard title={<span className="inline-flex items-center gap-2"><AlertTriangle size={16} className="text-crit" /> Trigger a sample wastage event</span>} subtitle="Marks the room unoccupied and immediately creates a rule-based wastage event at the chosen power so you can demonstrate alerts, records and recommendations.">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Room" htmlFor="sim-wastage-room">
                  <Select id="sim-wastage-room" value={wastageRoom} onChange={(e) => setWastageRoom(e.target.value)}>
                    {status.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </Select>
                </Field>
                <Field label="Power (W)" htmlFor="sim-wastage-power" hint="Use a value above the room threshold, e.g. 450 W.">
                  <Input id="sim-wastage-power" type="number" min="50" max="15000" step="10" value={wastagePower} onChange={(e) => setWastagePower(e.target.value)} />
                </Field>
              </div>
              <div className="mt-3">
                <Button size="sm" variant="danger" icon={AlertTriangle} loading={busy === "wastage"} disabled={!wastageRoom} onClick={() => void act("wastage", () => api("/simulation/trigger-wastage", { method: "POST", body: { household_id: hid, room_id: Number(wastageRoom), power_w: Number(wastagePower) || 450 } }))}>Trigger sample wastage event</Button>
              </div>
              {status.active_forgotten_loads.length > 0 && (
                <div className="mt-3 space-y-1.5">
                  {status.active_forgotten_loads.map((s) => (
                    <p key={s.room_id} className="rounded-lg border border-crit/25 bg-crit/[0.06] px-3 py-2 text-xs text-rose-100">
                      Active forgotten load: {status.rooms.find((r) => r.id === s.room_id)?.name || `Room #${s.room_id}`} at {fmtPower(s.watts)} until {fmtDateTime(s.until).split(", ")[1] || fmtDateTime(s.until)}
                    </p>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>

          <SectionCard title="About this simulation">
            <p className="text-xs leading-relaxed text-muted">{status.note} Simulation only runs for households whose status is “running”; other households keep their stored data unchanged. Ticks generate live room readings, main-meter readings, PIR motion, BLE sightings and device heartbeats; realistic loads follow time of day, occupancy and room type. Use the host Alerts, Wastage Records and ML Analytics pages to verify the results.</p>
          </SectionCard>
        </>
      )}
    </div>
  );
}
