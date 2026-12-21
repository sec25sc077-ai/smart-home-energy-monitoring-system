# MQTT integration reference

The backend can subscribe directly to an MQTT broker (`MQTT_ENABLED=true`) or an
edge gateway can forward MQTT messages to the REST ingestion endpoints
(`iot/gateway/gateway.py`). Both paths use the same validation and storage
pipeline and store hardware rows with `source="hardware"` and `is_demo=false`.

Run only **one** path at a time to avoid duplicate ingestion.

## Topic structure

Default prefix: `home` (`MQTT_TOPIC_PREFIX`).

| Topic | Published by | Purpose |
|---|---|---|
| `home/{household_id}/main/energy` | Main meter ESP32 node | Main EB meter reading |
| `home/{household_id}/room/{room_id}/energy` | Room ESP32 node | Room PZEM reading |
| `home/{household_id}/room/{room_id}/occupancy` | Room node (PIR) | Motion / occupancy state |
| `home/{household_id}/room/{room_id}/ble` | Room node (BLE receiver) | Wearable sighting with RSSI |
| `home/{household_id}/device/{device_id}/status` | Any ESP32 node | Online / offline / error heartbeat (retained + LWT) |

## Payloads (JSON)

`.../energy` (room or main):
```json
{
  "device_id": "ESP32-HH1-ROOM6",
  "sensor_id": "PZEM-HH1-ROOM6",
  "voltage": 231.4,
  "current": 0.62,
  "power": 143.5,
  "energy_kwh": 0.00398,
  "total_kwh": 152.221,
  "frequency": 50.02,
  "power_factor": 0.94,
  "ts": "2026-12-21T10:15:30Z"
}
```
`energy_kwh` is the energy since the previous publish (the PZEM cumulative counter
is used to compute the delta). `total_kwh`, `frequency`, `power_factor` and `ts`
are optional; when `ts` is omitted the server receive time is used.

`.../occupancy`:
```json
{ "device_id": "ESP32-HH1-ROOM6", "state": "motion", "ts": "2026-12-21T10:15:30Z" }
```
Allowed `state`: `motion`, `clear`, `occupied`, `unoccupied`, `uncertain`.
`motion` sets activity and keeps the room occupied for the configured occupancy
timeout, then `uncertain` for one more timeout period, then `unoccupied` (the
backend's state machine does this automatically).

`.../ble`:
```json
{ "wearable_id": "AARAV-01", "rssi": -61, "ts": "2026-12-21T10:15:30Z" }
```
`wearable_id` must match a wearable assigned to a resident of that household.
RSSI must be between -120 and 20 dBm. RSSI gives an approximate room only and
must not be presented as a precise position.

`.../status`:
```json
{ "status": "online", "ip_address": "192.168.1.51", "firmware_version": "1.0.0" }
```
Allowed `status`: `online`, `offline`, `error`. The `device_id` comes from the
topic. The backend raises alerts when a device or sensor goes offline or stops
sending readings.

## Quick test with mosquitto

```bash
mosquitto_pub -h 127.0.0.1 -t home/1/room/6/energy -q 1 -m '{
  "device_id":"ESP32-HH1-ROOM6","sensor_id":"PZEM-HH1-ROOM6",
  "voltage":230.5,"current":0.44,"power":101.4,"energy_kwh":0.0032}'

mosquitto_pub -h 127.0.0.1 -t home/1/room/6/occupancy -q 1 -m '{"device_id":"ESP32-HH1-ROOM6","state":"motion"}'
mosquitto_pub -h 127.0.0.1 -t home/1/room/6/ble -q 1 -m '{"wearable_id":"AARAV-01","rssi":-63}'
mosquitto_pub -h 127.0.0.1 -t home/1/device/ESP32-HH1-ROOM6/status -q 1 -r -m '{"status":"online"}'
```

The household, room, device and sensor must exist first (register them in the
Host Console, or they are created automatically when a household registers).

## REST ingestion (gateway / scripts)

| Endpoint | Body |
|---|---|
| `POST /iot/energy-reading` | energy payload above + `room_id` (omit for main meter) + `household_id` |
| `POST /iot/occupancy-event` | `{room_id, device_id, state, ts?}` |
| `POST /iot/ble-event` | `{room_id, wearable_id, rssi, ts?}` |
| `POST /iot/device-status` | `{device_id, status, ip_address?, firmware_version?, ts?}` |

Authentication: header `X-IoT-Key: <IOT_API_KEY>` (required when the backend has
`IOT_API_KEY` set, and always in production). A host bearer token is also
accepted. Interactive schema documentation: `{backend}/docs`.
