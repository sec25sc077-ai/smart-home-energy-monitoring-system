# Hardware integration guide (ESP32 · PZEM-004T · PIR · BLE)

This guide explains how to replace Simulation Mode with real hardware without
changing the frontend. The backend exposes one common ingestion pipeline for
REST, MQTT and simulation; only the `source` and `is_demo` flags differ.

> **Electrical safety.** Mains voltage is dangerous. All mains-side work —
> installing the PZEM-004T module and its split-core CT clamp, the main-meter
> connection and any wiring — must be done by a qualified electrician, inside an
> insulated enclosure, with the supply isolated. Never connect mains wiring to
> ESP32 GPIO pins or to a breadboard. Use properly rated 5 V supplies and keep
> low-voltage and mains wiring physically separated. Do not modify or open the
> utility (EB) meter; use an approved smart-meter interface or a separately
> installed, properly rated monitoring device.

## 1. Bill of materials (per household)

| Item | Qty | Purpose |
|---|---|---|
| ESP32 DevKit v1 (or ESP32-C3 board for the band) | 1 per room + 1 main + 1 gateway host | Room nodes, main meter node, edge gateway |
| PZEM-004T v3.0 (100 A CT) with opto-isolated UART | 1 per room + 1 main | Voltage, current, power, energy (kWh), frequency, power factor |
| HC-SR501 PIR motion sensor | 1 per room | Occupancy / motion |
| BLE wearable band or BLE tag | 1 per resident | Resident identification |
| 5 V / 2 A isolated supplies, enclosures, DIN rail, fuses | — | Power and safety |
| Raspberry Pi / mini-PC (optional) | 1 | Edge gateway with offline buffer |

## 2. Wiring summary

**PZEM-004T v3 → ESP32 (UART2):**

| PZEM pin | ESP32 pin | Note |
|---|---|---|
| TX | GPIO16 (RX2) | PZEM TX is 5 V; use a divider/level shifter if desired |
| RX | GPIO17 (TX2) | 3.3 V logic is accepted by the PZEM RX input |
| 5V | 5V (separate rated supply) | PZEM needs ~5 V / 80 mA |
| GND | GND | Common ground with ESP32 |

PZEM mains terminals: connect the CT clamp around the live conductor of the
circuit being measured (one per room circuit, or the main incoming live
conductor for the main meter node) and the voltage terminals to L/N on the same
isolated circuit, as described in the PZEM datasheet. The CT clamp arrow must
point in the direction of load current.

**PIR sensor (HC-SR501) → room node:**

| PIR pin | ESP32 pin |
|---|---|
| VCC | 5 V (or 3V3 if your module is 3.3 V-only) |
| GND | GND |
| OUT | GPIO27 |

Set the PIR module to "H" (repeatable trigger) mode, sensitivity mid-range, and
a ~10–20 s hold time. The backend applies the real occupancy timeout
(`occupancy_timeout_seconds`, default 180 s) and the uncertain phase.

**BLE band:** no wiring. Use `iot/esp32/ble_band/ble_band.ino` as a development
band, or map an existing band's advertised name/MAC to the resident's
`wearable_id`.

## 3. Firmware

Arduino IDE (ESP32 board package 2.0.17 or 3.x) with libraries:

- `PubSubClient` (Nick O'Leary)
- `ArduinoJson` v7 (Benoit Blanchon)
- `PZEM004Tv30` (Mandar1jn)
- `ESP32 BLE Arduino` (bundled with the board package)

Sketches in this repository:

| Sketch | Role | Topics |
|---|---|---|
| `iot/esp32/main_meter_node/main_meter_node.ino` | Main EB meter node (`device_type: main_meter`) | `home/{hh}/main/energy`, `home/{hh}/device/{id}/status` |
| `iot/esp32/room_node/room_node.ino` | Room node (`device_type: room_node`) | `home/{hh}/room/{room}/energy`, `.../occupancy`, `.../ble`, `home/{hh}/device/{id}/status` |
| `iot/esp32/ble_band/ble_band.ino` | Development wearable band advertising `WW-<wearable_id>` | — (advertises BLE only) |

For each device, edit the constants at the top of the sketch: Wi-Fi credentials,
MQTT broker address and credentials, `HOUSEHOLD_ID`, `ROOM_ID` (room nodes),
`DEVICE_ID` and `SENSOR_ID` exactly as registered in the backend.

The sketches use Last Will and Testament on the status topic, so the broker marks
a node `offline` automatically if it disconnects unexpectedly. On boot the node
publishes `online`.

## 4. Register the devices in the backend

1. Sign in to the Host Console → **Registered Households** → select the
   household → note its numeric ID (shown as `#id`) and the room IDs in the
   household details.
2. **IoT Device Management → Register device**:
   - main meter: type `main_meter`, device ID e.g. `ESP32-MAIN-01`.
   - room node: type `room_node`, pick the room, device ID e.g. `ESP32-HH1-ROOM6`.
   - The matching PZEM sensor is created automatically (`pzem004t` or `main_meter`).
3. **Registered Residents → Edit**: assign each resident a `wearable_id`
   (e.g. `AARAV-01`). The band advertises `WW-AARAV-01`; the room node strips the
   `WW-` prefix before publishing.
4. Copy the device IDs and household/room IDs into the firmware constants.

## 5. Choose how readings reach the backend

### Option A — Backend subscribes to MQTT directly

Set on the backend (Render / `.env`) and restart:

```env
MQTT_ENABLED=true
MQTT_BROKER_URL=mqtts://your-broker.example.com:8883   # or mqtt://host:1883
MQTT_USERNAME=...
MQTT_PASSWORD=...
MQTT_TOPIC_PREFIX=home
```

The backend connects in a background thread, subscribes to the five topic
patterns and validates every message. If the broker is unreachable the backend
keeps running and reconnects automatically.

> Managed hosts (including Render) are usually reachable over the public
> internet. A home MQTT broker needs a secure bridge (TLS + strong credentials,
> e.g. HiveMQ Cloud, EMQX Cloud, Mosquitto with TLS, or a VPN/Tailscale). Do not
> expose an unauthenticated broker to the internet.

### Option B — Edge gateway with offline buffer (recommended for real homes)

Run `iot/gateway/gateway.py` on a Raspberry Pi / mini-PC on the home network:

```bash
pip install -r iot/gateway/requirements.txt
export IOT_API_KEY="<the backend's IOT_API_KEY>"
python iot/gateway/gateway.py \
  --broker 127.0.0.1 --port 1883 \
  --api-base https://<your-backend>.onrender.com \
  --api-key "$IOT_API_KEY" \
  --buffer gateway_outbox.db
```

The gateway subscribes to `home/#`, translates each topic into the matching REST
payload and POSTs it to `/iot/*` with `X-IoT-Key`. If the internet or backend is
unavailable, rows are stored in a local SQLite outbox and retried in order every
`--flush-interval` seconds (default 15). The log line
`Synced N buffered reading(s). Last successful sync: ...` records the last
successful synchronisation. Keep the backend's own MQTT bridge disabled when the
gateway is used.

`IOT_API_KEY` is required on the backend in production (ingestion returns HTTP
503 otherwise) and strongly recommended in development. Send it as `X-IoT-Key`.
A host bearer token is also accepted.

## 6. Verify

- Host Console → **IoT Device Management**: device shows `online`, last seen updates.
- **Rooms & Sensors → Sensors**: PZEM/PIR/BLE sensors show `online` with a recent reading time.
- Resident dashboard: live power for the room, DEMO DATA badges disappear once a
  household only contains hardware rows (existing demo rows keep their flag).
- Turn a load on in an unoccupied room above the threshold for longer than
  `wastage_duration_seconds` → a **Wastage Records** entry and alert appear.
- Walk into the room with a band: the room shows `Occupied` and the resident is
  listed under identified residents (RSSI approximate).
- Unplug a node and wait for the watchdog (about 3 minutes) → missing-reading and
  offline alerts are raised.

## 7. Troubleshooting

| Symptom | Check |
|---|---|
| PZEM reading NaN / zero | UART wiring (RX/TX crossed correctly), 5 V supply, CT clamp closed around a single live conductor, PZEM address |
| Node online but no readings stored | Topic prefix matches `MQTT_TOPIC_PREFIX`; household/room/device IDs match; backend log shows validation errors; MQTT credentials/TLS port |
| BLE residents never identified | Band advertises `WW-<id>` (active scan), wearable ID assigned to resident in the same household, BLE receiver within a few metres |
| Occupancy stays occupied | PIR is re-triggering or BLE sightings continue; check `occupancy_timeout_seconds` and the room's PIR events |
| Wastage not raised | Room must be unoccupied, power above threshold + room allowance for the full duration, sensor online with fresh readings |
| Gateway backlog grows | Backend URL/API key wrong (HTTP 401/503), device not registered (HTTP 4xx is rejected, not queued), or internet down |
